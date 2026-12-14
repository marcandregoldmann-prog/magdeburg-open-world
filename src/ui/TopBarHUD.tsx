import { Activity, Eye, MapPin, Maximize2, Minimize2 } from 'lucide-react';
import { QUALITY_PRESETS, type QualityPresetId } from '../config/graphics';
import type { ExplorerViewMode } from '../engine/camera/FreeExplorerCamera';

interface TopBarHUDProps {
  districtLabel: string;
  elevationAboveElbe: number;
  qualityPreset: QualityPresetId;
  onChangeQuality: (id: QualityPresetId) => void;
  viewMode: ExplorerViewMode;
  onChangeViewMode: (mode: ExplorerViewMode) => void;
  debugOpen: boolean;
  onToggleDebug: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const PRESET_ORDER: QualityPresetId[] = ['sharp2k', 'balanced', 'performance'];

export function TopBarHUD({
  districtLabel,
  elevationAboveElbe,
  qualityPreset,
  onChangeQuality,
  viewMode,
  onChangeViewMode,
  debugOpen,
  onToggleDebug,
  isFullscreen,
  onToggleFullscreen,
}: TopBarHUDProps) {
  return (
    <header className="top-bar">
      <div className="brand-district hud-interactive">
        <span className="brand-title">MAGDEBURG 1:1</span>
        <span className="brand-divider" />
        <span className="district-pill">
          <MapPin size={14} />
          <span>{districtLabel}</span>
        </span>
        <span className="elev-readout">+{elevationAboveElbe.toFixed(1)} m ü. Elbe</span>
      </div>

      <div className="top-controls hud-interactive">
        <div className="segmented-group" role="group" aria-label="Kamera-Ansicht">
          <button
            type="button"
            className={`seg-btn ${viewMode === 'aerial' ? 'active' : ''}`}
            onClick={() => onChangeViewMode('aerial')}
            title="Übersichts-Flugkamera"
          >
            <Eye size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
            Übersicht
          </button>
          <button
            type="button"
            className={`seg-btn ${viewMode === 'street' ? 'active' : ''}`}
            onClick={() => onChangeViewMode('street')}
            title="Straßen-Perspektive"
          >
            Straße
          </button>
        </div>

        <div className="segmented-group" role="group" aria-label="Grafik-Preset">
          {PRESET_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              className={`seg-btn ${qualityPreset === id ? 'active' : ''}`}
              onClick={() => onChangeQuality(id)}
              title={QUALITY_PRESETS[id].description}
            >
              {QUALITY_PRESETS[id].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`icon-btn ${debugOpen ? 'active' : ''}`}
          onClick={onToggleDebug}
          aria-pressed={debugOpen}
          title="FPS & Draw-Call Monitor"
        >
          <Activity size={15} />
          <span>Stats</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? 'Vollbild verlassen' : 'Vollbild'}
          title={isFullscreen ? 'Vollbild verlassen' : 'Vollbild aktivieren'}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </div>
    </header>
  );
}
