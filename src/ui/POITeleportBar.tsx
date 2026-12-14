import { MAGDEBURG_POIS, type MagdeburgPOI } from '../config/magdeburg';

interface POITeleportBarProps {
  activePoiId: string;
  onSelectPoi: (poi: MagdeburgPOI) => void;
}

export function POITeleportBar({ activePoiId, onSelectPoi }: POITeleportBarProps) {
  return (
    <div className="bottom-bar">
      <nav className="poi-dock hud-interactive" aria-label="Magdeburg Wahrzeichen Schnellreise">
        {MAGDEBURG_POIS.map((poi) => (
          <button
            key={poi.id}
            type="button"
            className={`poi-btn ${activePoiId === poi.id ? 'active' : ''}`}
            onClick={() => onSelectPoi(poi)}
          >
            <span className="poi-name">{poi.name}</span>
            <span className="poi-sub">{poi.subtitle}</span>
          </button>
        ))}
      </nav>

      <div className="controls-hint">
        Ziehen: Umschauen · Rechtsklick: Schwenken · WASD/E/Q: Fliegen · Scroll: Zoom
      </div>
    </div>
  );
}
