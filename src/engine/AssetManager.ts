import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { ASSETS_MANIFEST, type PBRTextureSetManifest, type TextureSetKey } from '../config/assets';

export interface LoadedPBRTextureSet {
  diffuse: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
  repeatMeters: number;
}

export class AssetManager {
  readonly loadingManager = new THREE.LoadingManager();
  readonly dracoLoader: DRACOLoader;
  readonly ktx2Loader: KTX2Loader;
  readonly gltfLoader: GLTFLoader;
  readonly rgbeLoader: RGBELoader;
  readonly textureLoader: THREE.TextureLoader;

  private readonly pmrem: THREE.PMREMGenerator;
  private textureSets = new Map<TextureSetKey, LoadedPBRTextureSet>();
  private envTextures = new Map<string, THREE.Texture>();
  private maxAnisotropy = 4;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.dracoLoader = new DRACOLoader(this.loadingManager);
    this.dracoLoader.setDecoderPath(ASSETS_MANIFEST.decoders.draco);

    this.ktx2Loader = new KTX2Loader(this.loadingManager);
    this.ktx2Loader.setTranscoderPath(ASSETS_MANIFEST.decoders.basis);
    this.ktx2Loader.detectSupport(renderer);

    this.gltfLoader = new GLTFLoader(this.loadingManager);
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);

    this.rgbeLoader = new RGBELoader(this.loadingManager);
    this.textureLoader = new THREE.TextureLoader(this.loadingManager);
  }

  setAnisotropy(anisotropy: number): void {
    this.maxAnisotropy = Math.min(anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    for (const set of this.textureSets.values()) {
      set.diffuse.anisotropy = this.maxAnisotropy;
      set.normal.anisotropy = this.maxAnisotropy;
      set.roughness.anisotropy = this.maxAnisotropy;
    }
  }

  async preloadCore(onProgress?: (fraction: number, detail: string) => void): Promise<THREE.Texture> {
    const texEntries = Object.entries(ASSETS_MANIFEST.textures) as [
      TextureSetKey,
      PBRTextureSetManifest,
    ][];
    const totalSteps = texEntries.length * 3 + 1;
    let completed = 0;

    const bump = (detail: string) => {
      completed++;
      onProgress?.(Math.min(1, completed / totalSteps), detail);
    };

    const envPromise = this.loadHdriEnv(ASSETS_MANIFEST.hdri.golden_hour.url)
      .then((tex) => {
        bump('Golden-Hour HDRI');
        return tex;
      })
      .catch(() => {
        const fb = this.createProceduralSkyEnv();
        bump('Prozedurales HDRI-Fallback');
        return fb;
      });

    await Promise.all(
      texEntries.map(async ([key, manifest]) => {
        const [diffuse, normal, roughness] = await Promise.all([
          this.loadTextureSafe(manifest.diffuse, true, () => this.createFallbackTexture(key, 'diffuse')).finally(() =>
            bump(`PBR Albedo (${key})`)
          ),
          this.loadTextureSafe(manifest.normal, false, () => this.createFallbackTexture(key, 'normal')).finally(() =>
            bump(`PBR Normal (${key})`)
          ),
          this.loadTextureSafe(manifest.roughness, false, () => this.createFallbackTexture(key, 'roughness')).finally(
            () => bump(`PBR Roughness (${key})`)
          ),
        ]);

        this.textureSets.set(key, {
          diffuse,
          normal,
          roughness,
          repeatMeters: manifest.repeatMeters,
        });
      })
    );

    const envMap = await envPromise;
    this.envTextures.set('golden_hour', envMap);
    return envMap;
  }

  getTextureSet(key: TextureSetKey): LoadedPBRTextureSet {
    const found = this.textureSets.get(key);
    if (!found) {
      throw new Error(`Texture set "${key}" requested before preloadCore()`);
    }
    return found;
  }

  getEnvTexture(id: 'golden_hour' | 'daylight' | 'night' = 'golden_hour'): THREE.Texture | undefined {
    return this.envTextures.get(id);
  }

  private loadHdriEnv(url: string): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.rgbeLoader.load(
        url,
        (equirect) => {
          equirect.mapping = THREE.EquirectangularReflectionMapping;
          const pmremTarget = this.pmrem.fromEquirectangular(equirect);
          equirect.dispose();
          resolve(pmremTarget.texture);
        },
        undefined,
        reject
      );
    });
  }

  private loadTextureSafe(
    url: string,
    isColor: boolean,
    fallbackFactory: () => THREE.Texture
  ): Promise<THREE.Texture> {
    return new Promise((resolve) => {
      this.textureLoader.load(
        url,
        (tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = this.maxAnisotropy;
          tex.needsUpdate = true;
          resolve(tex);
        },
        undefined,
        () => {
          const fb = fallbackFactory();
          fb.wrapS = THREE.RepeatWrapping;
          fb.wrapT = THREE.RepeatWrapping;
          fb.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          fb.anisotropy = this.maxAnisotropy;
          fb.needsUpdate = true;
          resolve(fb);
        }
      );
    });
  }

  private createFallbackTexture(key: TextureSetKey, channel: 'diffuse' | 'normal' | 'roughness'): THREE.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    if (channel === 'normal') {
      ctx.fillStyle = 'rgb(128,128,255)';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 600; i++) {
        const x = (i * 53) % size;
        const y = (i * 97) % size;
        const n = 122 + (i % 13);
        ctx.fillStyle = `rgb(${n},${n},255)`;
        ctx.fillRect(x, y, 2, 2);
      }
    } else if (channel === 'roughness') {
      const base = key === 'asphalt' ? 195 : key === 'grass' ? 230 : 210;
      ctx.fillStyle = `rgb(${base},${base},${base})`;
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 800; i++) {
        const v = Math.max(80, Math.min(250, base + ((i * 19) % 32) - 16));
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect((i * 37) % size, (i * 61) % size, 3, 3);
      }
    } else {
      const palette: Record<TextureSetKey, [number, number, number]> = {
        asphalt: [62, 65, 70],
        pavement: [148, 144, 136],
        plaster: [224, 214, 198],
        brick: [152, 82, 62],
        concrete: [164, 166, 168],
        roof_tiles: [154, 72, 48],
        roof_slate: [68, 72, 78],
        grass: [86, 118, 66],
      };
      const [r, g, b] = palette[key];
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 900; i++) {
        const delta = ((i * 29) % 24) - 12;
        ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r + delta))},${Math.max(
          0,
          Math.min(255, g + delta)
        )},${Math.max(0, Math.min(255, b + delta))})`;
        ctx.fillRect((i * 41) % size, (i * 73) % size, 3, 3);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }

  private createProceduralSkyEnv(): THREE.Texture {
    const scene = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(20, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, -0.2, 1.0);
          vec3 zenith = vec3(0.18, 0.38, 0.68);
          vec3 horizon = vec3(0.95, 0.66, 0.40);
          vec3 ground = vec3(0.24, 0.21, 0.18);
          vec3 col = h >= 0.0
            ? mix(horizon, zenith, pow(h, 0.55))
            : mix(horizon * 0.55, ground, clamp(-h * 4.0, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));
    const rt = this.pmrem.fromScene(scene, 0.04);
    skyGeo.dispose();
    skyMat.dispose();
    return rt.texture;
  }

  dispose(): void {
    for (const set of this.textureSets.values()) {
      set.diffuse.dispose();
      set.normal.dispose();
      set.roughness.dispose();
    }
    this.textureSets.clear();
    for (const env of this.envTextures.values()) {
      env.dispose();
    }
    this.envTextures.clear();
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
    this.pmrem.dispose();
  }
}
