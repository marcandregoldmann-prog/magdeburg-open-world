import type { QualityPresetId } from '../config/graphics';
import type { DistrictInfo } from '../config/magdeburg';

export interface LoadingProgressEvent {
  progress: number; // 0..100
  stage: string;
  detail?: string;
}

export interface TelemetryEvent {
  fps: number;
  drawCalls: number;
  triangles: number;
  activeChunks: number;
  loadedBuildings: number;
  totalBuildings: number;
  webglContextLost: boolean;
  gpuRenderer: string;
  renderWidth: number;
  renderHeight: number;
  dpr: number;
  lat: number;
  lon: number;
  elevationAboveElbe: number;
  cameraHeight: number;
  district: DistrictInfo;
}

export type EngineEventMap = {
  loading: LoadingProgressEvent;
  ready: { buildings: number; roads: number; trams: number; totalChunks: number };
  telemetry: TelemetryEvent;
  qualityChanged: { preset: QualityPresetId };
  error: { message: string };
};

export type EngineEventKey = keyof EngineEventMap;

export class EventBus {
  private listeners = new Map<EngineEventKey, Set<(payload: never) => void>>();

  on<K extends EngineEventKey>(event: K, cb: (payload: EngineEventMap[K]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const fn = cb as (payload: never) => void;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }

  emit<K extends EngineEventKey>(event: K, payload: EngineEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      (cb as (p: EngineEventMap[K]) => void)(payload);
    }
  }
}
