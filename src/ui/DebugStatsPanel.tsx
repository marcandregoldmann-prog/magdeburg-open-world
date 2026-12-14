import type { TelemetryEvent } from '../engine/EventBus';

interface DebugStatsPanelProps {
  telemetry: TelemetryEvent;
  totalChunks: number;
}

export function DebugStatsPanel({ telemetry, totalChunks }: DebugStatsPanelProps) {
  return (
    <aside className="debug-panel hud-interactive" aria-label="Engine Telemetrie">
      <div className="debug-header">WebGL2 ~2K Telemetrie</div>
      <div className="debug-row">
        <span className="debug-label">FPS</span>
        <span className="debug-value">{telemetry.fps}</span>
      </div>
      <div className="debug-row">
        <span className="debug-label">Draw Calls</span>
        <span className="debug-value">{telemetry.drawCalls}</span>
      </div>
      <div className="debug-row">
        <span className="debug-label">Triangles</span>
        <span className="debug-value">{telemetry.triangles.toLocaleString('de-DE')}</span>
      </div>
      <div className="debug-row">
        <span className="debug-label">Auflösung</span>
        <span className="debug-value">
          {telemetry.renderWidth}×{telemetry.renderHeight} ({telemetry.dpr}x)
        </span>
      </div>
      <div className="debug-row">
        <span className="debug-label">Chunks (250m)</span>
        <span className="debug-value">
          {telemetry.activeChunks} / {totalChunks}
        </span>
      </div>
      <div className="debug-row">
        <span className="debug-label">Höhe / Kamera</span>
        <span className="debug-value">
          +{telemetry.elevationAboveElbe.toFixed(1)}m / {telemetry.cameraHeight.toFixed(1)}m
        </span>
      </div>
      <div className="debug-row">
        <span className="debug-label">GPS</span>
        <span className="debug-value">
          {telemetry.lat.toFixed(4)}°N, {telemetry.lon.toFixed(4)}°E
        </span>
      </div>
    </aside>
  );
}
