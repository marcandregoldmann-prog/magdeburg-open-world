import { Copy, Terminal, Trash2, X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { mobileDebugStore, type DebugLogLevel } from '../debug/MobileDebugStore';
import type { TelemetryEvent } from '../engine/EventBus';

interface MobileDebugOverlayProps {
  telemetry: TelemetryEvent;
  totalChunks: number;
}

type LogFilter = 'all' | 'error' | 'webgl';

export function MobileDebugOverlay({ telemetry, totalChunks }: MobileDebugOverlayProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<LogFilter>('all');
  const [copied, setCopied] = useState(false);

  const snapshot = useSyncExternalStore(
    (cb) => mobileDebugStore.subscribe(cb),
    () => mobileDebugStore.getSnapshot()
  );

  const alertCount = snapshot.errorCount + (snapshot.webglContextLost || telemetry.webglContextLost ? 1 : 0);
  const isContextLost = snapshot.webglContextLost || telemetry.webglContextLost;

  const filteredEntries = snapshot.entries.filter((entry) => {
    if (filter === 'error') return entry.level === 'error' || entry.level === 'warn';
    if (filter === 'webgl') return entry.level === 'webgl';
    return true;
  });

  const handleCopy = async () => {
    const summary = [
      `FPS: ${telemetry.fps} | DrawCalls: ${telemetry.drawCalls} | Triangles: ${telemetry.triangles}`,
      `Gebäude: ${telemetry.loadedBuildings}/${telemetry.totalBuildings} | Chunks: ${telemetry.activeChunks}/${totalChunks}`,
      `Auflösung: ${telemetry.renderWidth}x${telemetry.renderHeight} (${telemetry.dpr}x) | WebGL: ${isContextLost ? 'LOST' : 'OK'}`,
      `GPU: ${telemetry.gpuRenderer}`,
      `GPS: ${telemetry.lat.toFixed(5)}, ${telemetry.lon.toFixed(5)}`,
      '--- Logs ---',
      ...snapshot.entries.map((e) => `[${e.time}] [${e.level.toUpperCase()}] [${e.source}] ${e.message}`),
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked on insecure context
    }
  };

  const levelClass = (lvl: DebugLogLevel) => {
    if (lvl === 'error') return 'log-error';
    if (lvl === 'webgl') return 'log-webgl';
    if (lvl === 'warn') return 'log-warn';
    return 'log-info';
  };

  return (
    <div
      className="mobile-debug-root"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`mobile-debug-toggle ${open ? 'active' : ''} ${alertCount > 0 ? 'has-alerts' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Mobile Debug-Konsole umschalten"
        title="Mobile Debug-Konsole (Errors, WebGL, FPS, Draw Calls, Gebäude)"
      >
        <Terminal size={15} />
        {alertCount > 0 && <span className="mobile-debug-badge">{alertCount}</span>}
      </button>

      {open && (
        <section className="mobile-debug-drawer" aria-label="Mobile Debug-Konsole">
          <div className="mobile-debug-head">
            <span className="mobile-debug-title">Mobile Debug-Konsole</span>
            <div className="mobile-debug-actions">
              <button
                type="button"
                className="dbg-mini-btn"
                onClick={handleCopy}
                title="Telemetrie & Logs kopieren"
              >
                <Copy size={12} />
                <span>{copied ? 'Kopiert' : 'Copy'}</span>
              </button>
              <button
                type="button"
                className="dbg-mini-btn"
                onClick={() => mobileDebugStore.clear()}
                title="Log-Einträge leeren"
              >
                <Trash2 size={12} />
              </button>
              <button
                type="button"
                className="dbg-mini-btn"
                onClick={() => setOpen(false)}
                aria-label="Debug-Konsole schließen"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div className="mobile-debug-metrics">
            <div className="dbg-metric">
              <span className="dbg-k">FPS</span>
              <span className="dbg-v">{telemetry.fps}</span>
            </div>
            <div className="dbg-metric">
              <span className="dbg-k">Draw Calls</span>
              <span className="dbg-v">{telemetry.drawCalls}</span>
            </div>
            <div className="dbg-metric">
              <span className="dbg-k">Gebäude</span>
              <span className="dbg-v">
                {telemetry.loadedBuildings.toLocaleString('de-DE')} /{' '}
                {telemetry.totalBuildings.toLocaleString('de-DE')}
              </span>
            </div>
            <div className="dbg-metric">
              <span className="dbg-k">Chunks</span>
              <span className="dbg-v">
                {telemetry.activeChunks} / {totalChunks}
              </span>
            </div>
            <div className="dbg-metric">
              <span className="dbg-k">Auflösung</span>
              <span className="dbg-v">
                {telemetry.renderWidth}×{telemetry.renderHeight} ({telemetry.dpr}x)
              </span>
            </div>
            <div className="dbg-metric">
              <span className="dbg-k">WebGL</span>
              <span className={`dbg-v ${isContextLost ? 'status-bad' : 'status-ok'}`}>
                {isContextLost ? 'CONTEXT LOST' : 'Aktiv'}
              </span>
            </div>
          </div>

          <div className="dbg-gpu-line" title={telemetry.gpuRenderer}>
            GPU: {telemetry.gpuRenderer}
          </div>

          <div className="dbg-filter-row" role="tablist" aria-label="Log-Filter">
            <button
              type="button"
              className={`dbg-filter-btn ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              Alle ({snapshot.entries.length})
            </button>
            <button
              type="button"
              className={`dbg-filter-btn ${filter === 'error' ? 'active' : ''}`}
              onClick={() => setFilter('error')}
            >
              Fehler ({snapshot.errorCount + snapshot.warnCount})
            </button>
            <button
              type="button"
              className={`dbg-filter-btn ${filter === 'webgl' ? 'active' : ''}`}
              onClick={() => setFilter('webgl')}
            >
              WebGL
            </button>
          </div>

          <div className="mobile-debug-logs">
            {filteredEntries.length === 0 ? (
              <div className="dbg-empty">Keine Fehler oder Warnungen protokolliert.</div>
            ) : (
              filteredEntries.map((entry) => (
                <div key={entry.id} className={`dbg-log-row ${levelClass(entry.level)}`}>
                  <span className="dbg-log-meta">
                    {entry.time} · {entry.source}
                  </span>
                  <span className="dbg-log-msg">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
