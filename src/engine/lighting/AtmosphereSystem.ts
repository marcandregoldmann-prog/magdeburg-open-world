import * as THREE from 'three';

export class AtmosphereSystem {
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyMesh: THREE.Mesh;
  readonly fog: THREE.FogExp2;
  readonly sunDirection = new THREE.Vector3();

  private readonly skyUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
  };

  private shadowMapSize = 2048;

  constructor(private readonly scene: THREE.Scene) {
    // Börde Golden Hour: low WSW sun illuminating Magdeburger Dom west facade & Elbe water path
    const elevationRad = THREE.MathUtils.degToRad(16);
    const azimuthRad = THREE.MathUtils.degToRad(242); // WSW
    this.sunDirection.set(
      Math.cos(elevationRad) * Math.sin(azimuthRad),
      Math.sin(elevationRad),
      Math.cos(elevationRad) * Math.cos(azimuthRad)
    ).normalize();

    this.sunLight = new THREE.DirectionalLight(0xffdcb0, 3.15);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 520;
    const frustum = 145;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.035;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x8fb8e6, 0x624d3b, 0.52);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2(0xd5b38c, 0.00082);
    scene.fog = this.fog;

    this.skyUniforms = {
      uSunDir: { value: this.sunDirection.clone() },
      uTime: { value: 0 },
      uZenithColor: { value: new THREE.Color(0x28548a) },
      uHorizonColor: { value: new THREE.Color(0xe6ac78) },
      uSunColor: { value: new THREE.Color(0xffe7bd) },
    };

    const skyGeo = new THREE.SphereGeometry(2800, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      name: 'BordeGoldenHourSky',
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = p * 2.03 + vec2(11.4, 7.1);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, -0.15, 1.0);
          float horizonBand = pow(1.0 - clamp(abs(dir.y), 0.0, 1.0), 4.0);

          vec3 skyCol = mix(uHorizonColor, uZenithColor, pow(clamp(h, 0.0, 1.0), 0.52));
          if (h < 0.0) {
            skyCol = mix(uHorizonColor * 0.72, vec3(0.16, 0.14, 0.12), clamp(-h * 5.0, 0.0, 1.0));
          }

          // Mie forward sun scattering & solar disc
          float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
          vec3 mieGlow = uSunColor * (pow(sunAmt, 10.0) * 0.35 + pow(sunAmt, 64.0) * 0.55);
          float sunDisc = smoothstep(0.9992, 0.99975, sunAmt);
          skyCol += mieGlow + uSunColor * sunDisc * 3.2;

          // Subtle wispy Börde evening clouds
          if (dir.y > 0.025) {
            vec2 cloudUv = dir.xz / (dir.y + 0.14) * 1.15 + vec2(uTime * 0.006, uTime * 0.0025);
            float n = fbm(cloudUv);
            float cloudMask = smoothstep(0.50, 0.80, n) * smoothstep(0.025, 0.18, dir.y);
            vec3 cloudLit = mix(vec3(0.56, 0.58, 0.66), uSunColor * 1.08, pow(sunAmt, 2.0) * 0.85 + horizonBand * 0.4);
            skyCol = mix(skyCol, cloudLit, cloudMask * 0.58);
          }

          gl_FragColor = vec4(skyCol, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    scene.add(this.skyMesh);
  }

  setShadowMapSize(size: number): void {
    if (size === this.shadowMapSize) return;
    this.shadowMapSize = size;
    this.sunLight.shadow.mapSize.set(size, size);
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
  }

  update(elapsedSec: number, focusPos: THREE.Vector3): void {
    this.skyUniforms.uTime.value = elapsedSec;
    this.skyMesh.position.copy(focusPos);

    // Texel-snapped directional shadow camera tracking (eliminates shadow shimmer)
    const frustumWidth = 290;
    const texelSize = frustumWidth / this.shadowMapSize;
    const snapX = Math.round(focusPos.x / texelSize) * texelSize;
    const snapZ = Math.round(focusPos.z / texelSize) * texelSize;

    this.sunLight.target.position.set(snapX, focusPos.y, snapZ);
    this.sunLight.position
      .copy(this.sunLight.target.position)
      .addScaledVector(this.sunDirection, 220);
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.sunLight.shadow.map?.dispose();
    this.scene.remove(this.skyMesh, this.sunLight, this.sunLight.target, this.hemiLight);
  }
}
