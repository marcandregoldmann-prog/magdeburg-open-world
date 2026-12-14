import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import type { QualityPreset } from '../../config/graphics';

export class PostProcessPipeline {
  readonly composer: EffectComposer;
  private readonly effectPass: EffectPass;
  private readonly bloomEffect: BloomEffect;
  private readonly toneMappingEffect: ToneMappingEffect;
  private readonly vignetteEffect: VignetteEffect;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    preset: QualityPreset
  ) {
    // Prevent double tone mapping: EffectComposer applies ACES Filmic once at the end
    renderer.toneMapping = THREE.NoToneMapping;

    const multisampling = this.resolveMultisampling(preset.multisampling);

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling,
    });

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    this.bloomEffect = new BloomEffect({
      luminanceThreshold: 0.94,
      luminanceSmoothing: 0.22,
      intensity: preset.bloom ? 0.44 : 0.0,
      mipmapBlur: true,
      radius: 0.72,
    });

    this.toneMappingEffect = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    this.vignetteEffect = new VignetteEffect({
      offset: 0.36,
      darkness: 0.30,
    });

    this.effectPass = new EffectPass(
      camera,
      this.bloomEffect,
      this.toneMappingEffect,
      this.vignetteEffect
    );
    this.composer.addPass(this.effectPass);
  }

  private resolveMultisampling(requested: number): number {
    if (requested <= 0) return 0;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.MAX_SAMPLES !== 'number') return 0;
    const maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES) || 0);
    return Math.min(requested, maxSamples);
  }

  applyPreset(preset: QualityPreset): void {
    this.composer.multisampling = this.resolveMultisampling(preset.multisampling);
    this.bloomEffect.intensity = preset.bloom ? 0.44 : 0.0;
  }

  setCamera(camera: THREE.PerspectiveCamera): void {
    this.composer.setMainCamera(camera);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
  }

  render(deltaSec: number): void {
    this.composer.render(deltaSec);
  }

  dispose(): void {
    this.effectPass.dispose();
    this.composer.dispose();
  }
}
