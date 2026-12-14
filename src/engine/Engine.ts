import * as THREE from 'three';
import { ASSETS_MANIFEST } from '../config/assets';
import {
  computeCappedPixelRatio,
  getDefaultQualityPresetId,
  QUALITY_PRESETS,
  type QualityPreset,
  type QualityPresetId,
} from '../config/graphics';
import {
  classifyDistrict,
  latLonToLocal,
  localToLatLon,
  MAGDEBURG_POIS,
  type MagdeburgPOI,
} from '../config/magdeburg';
import { mobileDebugStore } from '../debug/MobileDebugStore';
import { AssetManager } from './AssetManager';
import { FreeExplorerCamera, type ExplorerViewMode } from './camera/FreeExplorerCamera';
import { EventBus } from './EventBus';
import { AtmosphereSystem } from './lighting/AtmosphereSystem';
import { PostProcessPipeline } from './lighting/PostProcessPipeline';
import { ChunkManager } from './world/ChunkManager';
import { ElbeWaterSystem } from './world/ElbeWaterSystem';
import { TerrainSampler } from './world/TerrainSampler';
import type { MagdeburgWorldData } from './world/WorldTypes';

export class Engine {
  readonly events = new EventBus();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly assets: AssetManager;
  private readonly atmosphere: AtmosphereSystem;

  private postProcess!: PostProcessPipeline;
  private sampler!: TerrainSampler;
  private water!: ElbeWaterSystem;
  private chunkManager!: ChunkManager;
  private explorerCamera!: FreeExplorerCamera;

  private presetId: QualityPresetId = getDefaultQualityPresetId();
  private preset: QualityPreset = QUALITY_PRESETS[this.presetId];
  private currentDpr = 1;
  private viewportW = 1280;
  private viewportH = 720;

  private readonly gpuRenderer: string;
  private readonly isSoftwareGl: boolean;
  private webglContextLost = false;
  private rafId = 0;
  private paceTimerId = 0;
  private disposed = false;
  private running = false;
  private lastTimeMs = 0;
  private elapsedSec = 0;

  private fpsAccumTime = 0;
  private fpsAccumFrames = 0;
  private lastFps = 60;
  private telemetryTimer = 0;
  private sceneDrawCalls = 0;
  private sceneTriangles = 0;

  constructor(private readonly container: HTMLElement) {
    this.viewportW = Math.max(1, container.clientWidth || window.innerWidth);
    this.viewportH = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // MSAA handled by postprocessing EffectComposer
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // Single ACES Filmic pass inside PostProcessPipeline
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.gpuRenderer = this.detectGpuRenderer();
    this.isSoftwareGl = /swiftshader|llvmpipe|software|angle.*swiftshader/i.test(this.gpuRenderer);
    if (this.isSoftwareGl) {
      this.presetId = 'performance';
      this.preset = QUALITY_PRESETS.performance;
    }

    this.currentDpr = this.computeEffectiveDpr();
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(this.viewportW, this.viewportH, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xd5b38c);
    // Capture actual 3D scene draw calls & triangles right after RenderPass (before postprocessing passes)
    this.scene.onAfterRender = () => {
      this.sceneDrawCalls = this.renderer.info.render.calls;
      this.sceneTriangles = this.renderer.info.render.triangles;
    };

    this.assets = new AssetManager(this.renderer);
    this.assets.setAnisotropy(this.preset.maxAnisotropy);

    this.atmosphere = new AtmosphereSystem(this.scene);
    this.atmosphere.setShadowMapSize(this.preset.shadowMapSize);

    mobileDebugStore.log('info', 'Engine', `WebGL2 bereit (${this.gpuRenderer}) · Preset: ${this.presetId}`);
  }

  private computeEffectiveDpr(): number {
    const dpr = computeCappedPixelRatio(this.preset, this.viewportW, this.viewportH);
    return this.isSoftwareGl ? Math.min(dpr, 0.75) : dpr;
  }

  private detectGpuRenderer(): string {
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      return raw || 'WebGL2';
    } catch {
      return 'WebGL2';
    }
  }

  private onContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.webglContextLost = true;
    mobileDebugStore.recordWebGLContextEvent('lost', 'GPU-Kontext vom Browser freigegeben');
  };

  private onContextRestored = (): void => {
    this.webglContextLost = false;
    mobileDebugStore.recordWebGLContextEvent('restored', 'GPU-Kontext wiederhergestellt');
  };

  async init(): Promise<void> {
    try {
      this.events.emit('qualityChanged', { preset: this.presetId });
      this.events.emit('loading', {
        progress: 6,
        stage: 'Lade HDRI-Licht & PBR-Materialien',
        detail: 'Poly Haven Börde Golden Hour & Texturen',
      });

      const envMap = await this.assets.preloadCore((fraction, detail) => {
        this.events.emit('loading', {
          progress: Math.round(6 + fraction * 44),
          stage: 'Lade HDRI-Licht & PBR-Materialien',
          detail,
        });
      });

      if (this.disposed) return;
      this.scene.environment = envMap;
      this.scene.environmentIntensity = 1.05;

      this.events.emit('loading', {
        progress: 54,
        stage: 'Lade 1:1 Magdeburg Geodaten',
        detail: 'OpenStreetMap Gebäude, Straßen, MVB-Gleise & EU-DEM',
      });

      const res = await fetch(ASSETS_MANIFEST.data.world);
      if (!res.ok) {
        throw new Error(`Welt-Daten konnten nicht geladen werden (HTTP ${res.status})`);
      }
      const worldData: MagdeburgWorldData = await res.json();
      if (this.disposed) return;

      this.events.emit('loading', {
        progress: 72,
        stage: 'Generiere Topographie & Elbe-Shader',
        detail: `${worldData.buildings.length.toLocaleString('de-DE')} Gebäude & ${worldData.roads.length.toLocaleString('de-DE')} Straßen`,
      });

      this.sampler = new TerrainSampler(worldData);
      this.water = new ElbeWaterSystem(worldData, this.atmosphere.sunDirection, this.atmosphere.fog);
      this.scene.add(this.water.mesh);

      const startPoi = MAGDEBURG_POIS[0];
      this.explorerCamera = new FreeExplorerCamera(
        this.renderer.domElement,
        this.sampler,
        startPoi,
        this.viewportW / this.viewportH
      );

      this.postProcess = new PostProcessPipeline(
        this.renderer,
        this.scene,
        this.explorerCamera.camera,
        this.preset
      );
      this.postProcess.setSize(this.viewportW, this.viewportH);

      this.events.emit('loading', {
        progress: 86,
        stage: 'Erzeuge 1:1 Magdeburg Stadt-Chunks',
        detail: 'Domplatz, Fürstenwall, Grüne Zitadelle & Elbufer',
      });

      this.chunkManager = new ChunkManager(
        worldData,
        this.sampler,
        this.assets,
        this.preset.chunkRadius,
        this.preset.propDensity,
        this.isSoftwareGl ? 0 : 1
      );
      this.scene.add(this.chunkManager.root);

      const domLocal = latLonToLocal(startPoi.lat, startPoi.lon);
      this.chunkManager.prewarmAround(domLocal.x, domLocal.z, 1);

      window.addEventListener('resize', this.onResize);

      this.events.emit('loading', {
        progress: 100,
        stage: 'Magdeburg 1:1 bereit',
        detail: 'WebGL2 ACES Filmic Pipeline aktiv',
      });

      mobileDebugStore.log(
        'info',
        'Welt',
        `Magdeburg geladen: ${worldData.buildings.length} Gebäude, ${worldData.roads.length} Straßen`
      );

      this.events.emit('ready', {
        buildings: worldData.buildings.length,
        roads: worldData.roads.length,
        trams: worldData.trams.length,
        totalChunks: this.chunkManager.totalIndexedChunks,
      });

      this.emitTelemetrySnapshot();
      this.startLoop();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      mobileDebugStore.log('error', 'Engine', message);
      this.events.emit('error', { message });
    }
  }

  getQualityPresetId(): QualityPresetId {
    return this.presetId;
  }

  setQualityPreset(id: QualityPresetId): void {
    this.presetId = id;
    this.preset = QUALITY_PRESETS[id];
    this.assets.setAnisotropy(this.preset.maxAnisotropy);
    this.atmosphere.setShadowMapSize(this.preset.shadowMapSize);
    this.chunkManager?.setStreamingConfig(this.preset.chunkRadius, this.preset.propDensity);
    this.postProcess?.applyPreset(this.preset);
    this.onResize();
    this.events.emit('qualityChanged', { preset: id });
  }

  flyToPOI(poi: MagdeburgPOI): void {
    this.explorerCamera?.flyToPOI(poi);
  }

  setViewMode(mode: ExplorerViewMode): void {
    this.explorerCamera?.setViewMode(mode);
  }

  private onResize = (): void => {
    this.viewportW = Math.max(1, this.container.clientWidth || window.innerWidth);
    this.viewportH = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.currentDpr = this.computeEffectiveDpr();
    this.renderer.setPixelRatio(this.currentDpr);
    if (this.explorerCamera) {
      this.explorerCamera.camera.aspect = this.viewportW / this.viewportH;
      this.explorerCamera.camera.updateProjectionMatrix();
    }
    this.postProcess?.setSize(this.viewportW, this.viewportH);
  };

  private emitTelemetrySnapshot(): void {
    if (!this.explorerCamera || !this.sampler || !this.chunkManager) return;
    const camPos = this.explorerCamera.camera.position;
    const geo = localToLatLon(camPos.x, camPos.z);
    const groundY = this.sampler.getSurfaceHeight(camPos.x, camPos.z);
    this.events.emit('telemetry', {
      fps: this.lastFps,
      drawCalls: this.sceneDrawCalls,
      triangles: this.sceneTriangles,
      activeChunks: this.chunkManager.activeChunkCount,
      loadedBuildings: this.chunkManager.activeBuildingCount,
      totalBuildings: this.chunkManager.totalWorldBuildings,
      webglContextLost: this.webglContextLost,
      gpuRenderer: this.gpuRenderer,
      renderWidth: Math.round(this.viewportW * this.currentDpr),
      renderHeight: Math.round(this.viewportH * this.currentDpr),
      dpr: Number(this.currentDpr.toFixed(2)),
      lat: geo.lat,
      lon: geo.lon,
      elevationAboveElbe: Number(groundY.toFixed(1)),
      cameraHeight: Number(camPos.y.toFixed(1)),
      district: classifyDistrict(camPos.x, camPos.z),
    });
  }

  private startLoop(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimeMs = performance.now();
    const tick = (nowMs: number) => {
      if (this.disposed) return;
      const frameStart = performance.now();
      const dt = Math.min(0.1, (nowMs - this.lastTimeMs) / 1000);
      this.lastTimeMs = nowMs;
      this.elapsedSec += dt;

      if (!this.webglContextLost) {
        this.explorerCamera.update(dt);
        const camPos = this.explorerCamera.camera.position;

        this.atmosphere.update(this.elapsedSec, camPos);
        this.water.update(this.elapsedSec);
        this.chunkManager.update(this.elapsedSec, camPos.x, camPos.z, 1);

        this.postProcess.render(dt);
      }

      // Accumulate FPS and emit throttled HUD telemetry at 4 Hz
      this.fpsAccumTime += dt;
      this.fpsAccumFrames++;
      if (this.fpsAccumTime >= 0.5) {
        this.lastFps = Math.round(this.fpsAccumFrames / this.fpsAccumTime);
        this.fpsAccumTime = 0;
        this.fpsAccumFrames = 0;
      }

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.25) {
        this.telemetryTimer = 0;
        this.emitTelemetrySnapshot();
      }

      // Yield to browser compositor on software WebGL so UI clicks & screenshots stay responsive
      const workMs = performance.now() - frameStart;
      if (this.isSoftwareGl || workMs > 28) {
        const delayMs = this.isSoftwareGl ? Math.max(145, Math.round(workMs * 1.4)) : 24;
        this.paceTimerId = window.setTimeout(() => {
          if (!this.disposed) this.rafId = requestAnimationFrame(tick);
        }, delayMs);
      } else {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.paceTimerId);
    window.removeEventListener('resize', this.onResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.explorerCamera?.dispose();
    this.chunkManager?.dispose();
    this.water?.dispose();
    this.atmosphere.dispose();
    this.postProcess?.dispose();
    this.assets.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
