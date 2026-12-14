import type { LoadingProgressEvent } from '../engine/EventBus';

interface LoadingOverlayProps {
  status: LoadingProgressEvent;
  errorMessage: string | null;
}

export function LoadingOverlay({ status, errorMessage }: LoadingOverlayProps) {
  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <div className="loading-card">
        <div className="loading-eyebrow">1:1 Open-World WebGL2 Engine</div>
        <h1 className="loading-title">Magdeburg · Börde Golden Hour</h1>

        {errorMessage ? (
          <div className="error-box">
            <strong>Initialisierung fehlgeschlagen:</strong> {errorMessage}
          </div>
        ) : (
          <>
            <div>
              <div className="loading-stage">{status.stage}</div>
              <div className="loading-detail">{status.detail ?? ''}</div>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(4, status.progress)}%` }} />
            </div>
            <div className="loading-footer">
              <span>Ursprung: Domplatz 52.1246° N, 11.6345° E</span>
              <span>{status.progress}%</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
