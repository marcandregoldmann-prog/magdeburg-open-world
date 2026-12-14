import { useCallback, useEffect, useRef, useState } from 'react';
import { getDefaultQualityPresetId, type QualityPresetId } from './config/graphics';
import { DISTRICTS, MAGDEBURG_POIS, type MagdeburgPOI } from './config/magdeburg';
import type { ExplorerViewMode } from './engine/camera/FreeExplorerCamera';
import { Engine } from './engine/Engine';
import type { LoadingProgressEvent, TelemetryEvent } from './engine/EventBus';
import { DebugStatsPanel } from './ui/DebugStatsPanel';
import { LoadingOverlay } from './ui/LoadingOverlay';
import { MobileDebugOverlay } from './ui/MobileDebugOverlay';
import { POITeleportBar } from './ui/POITeleportBar';
import { TopBarHUD } from './ui/TopBarHUD';

const INITIAL_TELEMETRY: TelemetryEvent = {
  fps: 60,
  drawCalls: 0,
  triangles: 0,
  activeChunks: 0,
  loadedBuildings: 0,
  totalBuildings: 0,
  webglContextLost: false,
  gpuRenderer: 'WebGL2',
  renderWidth: 1280,
  renderHeight: 720,
  dpr: 1,
  lat: MAGDEBURG_POIS[0].lat,
  lon: MAGDEBURG_POIS[0].lon,
  elevationAboveElbe: 14.0,
  cameraHeight: 46.0,
  district: DISTRICTS.altstadt,
};

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Engine | null>(null);

  const [ready, setReady] = useState(false);
  const [totalChunks, setTotalChunks] = useState(0);
  const [loading, setLoading] = useState<LoadingProgressEvent>({
    progress: 2,
    stage: 'Initialisiere WebGL2 Engine',
    detail: 'Bereite Asset-Pipeline vor',
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [qualityPreset, setQualityPreset] = useState<QualityPresetId>(getDefaultQualityPresetId);
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('aerial');
  const [activePoiId, setActivePoiId] = useState<string>(MAGDEBURG_POIS[0].id);
  const [debugOpen, setDebugOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryEvent>(INITIAL_TELEMETRY);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const engine = new Engine(el);
    engineRef.current = engine;

    const unsubLoading = engine.events.on('loading', (ev) => setLoading(ev));
    const unsubReady = engine.events.on('ready', (ev) => {
      setTotalChunks(ev.totalChunks);
      setReady(true);
    });
    const unsubTelemetry = engine.events.on('telemetry', (ev) => setTelemetry(ev));
    const unsubQuality = engine.events.on('qualityChanged', (ev) => setQualityPreset(ev.preset));
    const unsubError = engine.events.on('error', (ev) => setErrorMessage(ev.message));

    engine.init();

    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      unsubLoading();
      unsubReady();
      unsubTelemetry();
      unsubQuality();
      unsubError();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleChangeQuality = useCallback((id: QualityPresetId) => {
    setQualityPreset(id);
    engineRef.current?.setQualityPreset(id);
  }, []);

  const handleChangeViewMode = useCallback((mode: ExplorerViewMode) => {
    setViewMode(mode);
    engineRef.current?.setViewMode(mode);
  }, []);

  const handleSelectPoi = useCallback((poi: MagdeburgPOI) => {
    setActivePoiId(poi.id);
    engineRef.current?.flyToPOI(poi);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if fullscreen blocked in embedded frame
    }
  }, []);

  return (
    <main className="app-shell">
      <div ref={viewportRef} className="viewport-canvas" />

      {ready && (
        <div className="hud-layer">
          <TopBarHUD
            districtLabel={telemetry.district.label}
            elevationAboveElbe={telemetry.elevationAboveElbe}
            qualityPreset={qualityPreset}
            onChangeQuality={handleChangeQuality}
            viewMode={viewMode}
            onChangeViewMode={handleChangeViewMode}
            debugOpen={debugOpen}
            onToggleDebug={() => setDebugOpen((v) => !v)}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
          />

          <div className="mid-row">
            {debugOpen && <DebugStatsPanel telemetry={telemetry} totalChunks={totalChunks} />}
          </div>

          <POITeleportBar activePoiId={activePoiId} onSelectPoi={handleSelectPoi} />
        </div>
      )}

      {!ready && <LoadingOverlay status={loading} errorMessage={errorMessage} />}
      <MobileDebugOverlay telemetry={telemetry} totalChunks={totalChunks} />
    </main>
  );
}

export default App;
