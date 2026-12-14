import * as THREE from 'three';
import { safeMergeGeometries } from './GeometryUtils';
import type { MagdeburgWorldData, XZPoint } from './WorldTypes';

export class ElbeWaterSystem {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSkyZenith: { value: THREE.Color };
    uSkyHorizon: { value: THREE.Color };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
  };

  constructor(world: MagdeburgWorldData, sunDir: THREE.Vector3, fog: THREE.FogExp2) {
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color(0xffe1ae) },
      uSkyZenith: { value: new THREE.Color(0x28548a) },
      uSkyHorizon: { value: new THREE.Color(0xe6ac78) },
      uFogColor: { value: fog.color.clone() },
      uFogDensity: { value: fog.density },
    };

    const geos: THREE.BufferGeometry[] = [];

    for (const poly of world.waters) {
      const g = this.triangulateWaterPolygon(poly.p, poly.h);
      if (g) geos.push(g);
    }

    for (const rl of world.riverLines) {
      const g = this.buildRiverRibbon(rl.pts, rl.w);
      if (g) geos.push(g);
    }

    const merged = safeMergeGeometries(geos) || new THREE.PlaneGeometry(10, 10);
    merged.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      name: 'ElbeWaterShader',
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: true,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;

        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          // Gentle river surface undulation flowing South -> North (-Z)
          float w = sin(wp.x * 0.08 + wp.z * 0.06 + uTime * 1.1) * 0.025;
          wp.y += w;
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec3 vWorldPos;

        float waterHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float waterNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = waterHash(i);
          float b = waterHash(i + vec2(1.0, 0.0));
          float c = waterHash(i + vec2(0.0, 1.0));
          float d = waterHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float waterFbm(vec2 p, float t) {
          // Multi-scale non-periodic ripples flowing North (-Z)
          float v = 0.0;
          v += 0.55 * waterNoise(p * 0.28 + vec2(0.0, t * 0.45));
          v += 0.30 * waterNoise(p * 0.78 + vec2(t * 0.14, t * 0.92));
          v += 0.15 * waterNoise(p * 1.95 + vec2(-t * 0.19, t * 1.45));
          return v;
        }

        void main() {
          vec2 xz = vWorldPos.xz;
          float dist = length(cameraPosition - vWorldPos);

          // Fade fine wave normal perturbation with distance to eliminate grazing Moire/banding
          float normalAtten = (1.0 - smoothstep(35.0, 380.0, dist)) * 0.32;

          float e = 0.35;
          float hc = waterFbm(xz, uTime);
          float hx = waterFbm(xz + vec2(e, 0.0), uTime);
          float hz = waterFbm(xz + vec2(0.0, e), uTime);

          vec3 N = normalize(vec3((hc - hx) * normalAtten / e, 1.0, (hc - hz) * normalAtten / e));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);

          // Smooth Schlick Fresnel
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.05 + 0.72 * pow(1.0 - ndv, 3.8);

          // Reflected sky matching Golden Hour horizon/zenith
          vec3 R = reflect(-V, N);
          float rY = clamp(R.y, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyHorizon * 0.88, uSkyZenith, pow(rY, 0.6));
          float rSun = max(dot(R, L), 0.0);
          skyRefl += uSunColor * (pow(rSun, 16.0) * 0.38);

          // Rich Elbe river sediment palette
          vec3 deepElbe = vec3(0.055, 0.125, 0.145);
          vec3 midElbe = vec3(0.095, 0.175, 0.185);
          vec3 waterBody = mix(deepElbe, midElbe, clamp(hc, 0.0, 1.0));

          vec3 col = mix(waterBody, skyRefl, clamp(fresnel, 0.0, 0.85));

          // Sun glitter path on river
          vec3 H = normalize(L + V);
          float ndh = max(dot(N, H), 0.0);
          float specTight = pow(ndh, 220.0) * 1.9;
          float specSoft = pow(ndh, 32.0) * 0.24;
          col += uSunColor * (specTight + specSoft);

          // Distance atmospheric fog
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 0.94);
        }
      `,
    });

    this.mesh = new THREE.Mesh(merged, mat);
    this.mesh.name = 'ElbeWaterMesh';
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 2;
  }

  private triangulateWaterPolygon(
    outer: XZPoint[],
    holes?: XZPoint[][]
  ): THREE.BufferGeometry | null {
    if (outer.length < 3) return null;
    const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
    const holeVecs = (holes || []).map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
    const allPts = [...contour];
    for (const hv of holeVecs) allPts.push(...hv);

    const tris = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
    if (!tris.length) return null;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];

    for (let i = 0; i < tris.length; i++) {
      const [ia, ib, ic] = tris[i];
      const p0 = allPts[ia];
      let p1 = allPts[ib];
      let p2 = allPts[ic];
      const cross2d = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
      if (cross2d > 0) {
        const tmp = p1;
        p1 = p2;
        p2 = tmp;
      }
      positions.push(p0.x, 0, p0.y, p1.x, 0, p1.y, p2.x, 0, p2.y);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      uvs.push(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
      colors.push(1, 1, 1, 1, 1, 1, 1, 1, 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geo;
  }

  private buildRiverRibbon(pts: XZPoint[], width: number): THREE.BufferGeometry | null {
    if (pts.length < 2) return null;
    const hw = width * 0.5;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];

    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const nx = -dz / len;
      const nz = dx / len;

      const al: [number, number] = [a[0] + nx * hw, a[1] + nz * hw];
      const ar: [number, number] = [a[0] - nx * hw, a[1] - nz * hw];
      const bl: [number, number] = [b[0] + nx * hw, b[1] + nz * hw];
      const br: [number, number] = [b[0] - nx * hw, b[1] - nz * hw];

      const y = -0.02;
      positions.push(
        al[0], y, al[1], bl[0], y, bl[1], br[0], y, br[1],
        al[0], y, al[1], br[0], y, br[1], ar[0], y, ar[1]
      );
      for (let k = 0; k < 6; k++) {
        normals.push(0, 1, 0);
        colors.push(1, 1, 1);
      }
      uvs.push(al[0], al[1], bl[0], bl[1], br[0], br[1], al[0], al[1], br[0], br[1], ar[0], ar[1]);
    }
    if (!positions.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geo;
  }

  update(elapsedSec: number): void {
    this.uniforms.uTime.value = elapsedSec;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
