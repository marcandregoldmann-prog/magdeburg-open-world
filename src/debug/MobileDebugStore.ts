export type DebugLogLevel = 'error' | 'warn' | 'webgl' | 'info';

export interface DebugLogEntry {
  id: number;
  time: string;
  level: DebugLogLevel;
  source: string;
  message: string;
}

export interface MobileDebugSnapshot {
  entries: DebugLogEntry[];
  errorCount: number;
  warnCount: number;
  webglContextLost: boolean;
}

function formatArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (arg instanceof Error) {
        return `${arg.name}: ${arg.message}`;
      }
      if (typeof arg === 'string') return arg;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(' ');
}

function nowTimestamp(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

class MobileDebugStore {
  private installed = false;
  private nextId = 1;
  private entries: DebugLogEntry[] = [];
  private errorCount = 0;
  private warnCount = 0;
  private webglContextLost = false;
  private listeners = new Set<() => void>();
  private snapshot: MobileDebugSnapshot = {
    entries: [],
    errorCount: 0,
    warnCount: 0,
    webglContextLost: false,
  };

  private origConsoleError: ((...args: unknown[]) => void) | null = null;
  private origConsoleWarn: ((...args: unknown[]) => void) | null = null;

  install(): void {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;

    this.origConsoleError = console.error.bind(console);
    this.origConsoleWarn = console.warn.bind(console);

    console.error = (...args: unknown[]) => {
      this.origConsoleError?.(...args);
      this.log('error', 'console.error', formatArgs(args));
    };

    console.warn = (...args: unknown[]) => {
      this.origConsoleWarn?.(...args);
      this.log('warn', 'console.warn', formatArgs(args));
    };

    window.addEventListener('error', (ev: ErrorEvent) => {
      const loc = ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno})` : '';
      const msg = ev.error instanceof Error ? ev.error.message : ev.message || 'Unbekannter Fehler';
      this.log('error', 'window.onerror', `${msg}${loc}`);
    });

    window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
      const reason =
        ev.reason instanceof Error
          ? `${ev.reason.name}: ${ev.reason.message}`
          : String(ev.reason || 'Promise abgelehnt');
      this.log('error', 'Promise', reason);
    });
  }

  log(level: DebugLogLevel, source: string, message: string): void {
    const trimmed = message.length > 420 ? `${message.slice(0, 417)}...` : message;
    const entry: DebugLogEntry = {
      id: this.nextId++,
      time: nowTimestamp(),
      level,
      source,
      message: trimmed,
    };

    if (level === 'error') this.errorCount++;
    else if (level === 'warn') this.warnCount++;

    this.entries = [entry, ...this.entries].slice(0, 120);
    this.publish();
  }

  recordWebGLContextEvent(state: 'lost' | 'restored', detail?: string): void {
    this.webglContextLost = state === 'lost';
    const msg =
      state === 'lost'
        ? `webglcontextlost${detail ? `: ${detail}` : ''}`
        : `webglcontextrestored${detail ? `: ${detail}` : ''}`;
    this.log('webgl', 'WebGL2', msg);
  }

  clear(): void {
    this.entries = [];
    this.errorCount = 0;
    this.warnCount = 0;
    this.publish();
  }

  getSnapshot(): MobileDebugSnapshot {
    return this.snapshot;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private publish(): void {
    this.snapshot = {
      entries: this.entries,
      errorCount: this.errorCount,
      warnCount: this.warnCount,
      webglContextLost: this.webglContextLost,
    };
    for (const cb of this.listeners) cb();
  }
}

export const mobileDebugStore = new MobileDebugStore();
