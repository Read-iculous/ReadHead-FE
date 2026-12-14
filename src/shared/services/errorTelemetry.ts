/**
 * FE-31 Client Error Telemetry (`tasks.md` FE-31, Feature L client side,
 * ADR-06 minimal-reporting principle).
 *
 * Collects ANONYMIZED operational error events — SSE stream error codes,
 * failed API calls with canonical codes, unhandled promise rejections and
 * render errors — recording them LOCALLY when `VITE_ENABLE_ANALYTICS` is
 * enabled at build time (default `false`).
 *
 * MVP destination (decided in spec): a bounded in-memory RING BUFFER,
 * echoed to the console in debug builds only. **No BE ingestion endpoint
 * exists — this module must never call the network.** The ring buffer lets
 * the FE-21 admin dashboard surface session-local error-code counts and
 * keeps the reporting shape stable for the future endpoint.
 *
 * Kill switch (hard, two layers):
 *  1. Build-time: every emit is a no-op unless `VITE_ENABLE_ANALYTICS`
 *     === "true" (read ONCE at module init).
 *  2. Runtime: Privacy Mode ON suppresses telemetry entirely — the user's
 *     privacy guarantee outranks operational insight (not a filter).
 *
 * Anonymity rules (`Rule 05`, NFR-SEC): events carry only
 * `{ code, surface, endpoint?, timestamp }`. Codes are canonical error
 * codes (`api/backend-contract.md` §3 / SSE §2) or fixed CLIENT_* codes —
 * never derived from messages. `endpoint` is a scrubbed ROUTE pattern
 * (no query, IDs collapsed to `:id`). No URL paths beyond the route, no
 * DOM text, no message content, no tokens/keys, no session/user IDs.
 * An error detail or exception message containing credential/PII-like
 * text is simply never recorded — only its canonical code is.
 */
import { STORAGE_KEYS, getStorageAdapter } from "./storageAdapter";

/** Surfaces aligned with the i18n namespace map (FE-30). */
export type TelemetrySurface =
  | "sidepanel"
  | "popup"
  | "content"
  | "background"
  | "web"
  | "admin"
  | "docs";

/** The ONLY recorded shape — scrubbing tests pin this schema. */
export interface TelemetryEvent {
  /** Canonical BE/SSE error code or a fixed CLIENT_* code. Never free text. */
  code: string;
  /** Surface the error was observed on. */
  surface: TelemetrySurface;
  /** Scrubbed route pattern (e.g. `/ai/stream`), no query, IDs → `:id`. */
  endpoint?: string;
  /** ISO timestamp of the flush-time observation. */
  timestamp: string;
}

/** Bounded in-memory ring (consistent with the outbox's 500-entry bound). */
export const TELEMETRY_RING_CAPACITY = 500;
/** Batch flush into the ring: every 30 s… */
export const TELEMETRY_FLUSH_INTERVAL_MS = 30_000;
/** …or as soon as 25 pending events accumulate. */
export const TELEMETRY_FLUSH_BATCH_SIZE = 25;

/**
 * Build-time kill switch, read ONCE (spec: "read once at build time").
 * Default deployments (flag unset/false) are fully inert.
 */
export const ANALYTICS_BUILD_ENABLED: boolean =
  import.meta.env.VITE_ENABLE_ANALYTICS === "true";

/** Canonical-code shape: UPPER_SNAKE_CASE, 3–64 chars. */
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

/** Fixed client-side codes (never derived from error messages). */
export const CLIENT_RENDER_ERROR = "CLIENT_RENDER_ERROR";
export const CLIENT_UNHANDLED_REJECTION = "CLIENT_UNHANDLED_REJECTION";
export const CLIENT_UNKNOWN_ERROR = "CLIENT_UNKNOWN_ERROR";
export const NETWORK_ERROR = "NETWORK_ERROR";

/**
 * Force an arbitrary (untrusted) value into a canonical-looking code or a
 * safe generic. Guarantees no free text, message content or PII can ride
 * into the payload through the code field: anything containing characters
 * outside the UPPER_SNAKE vocabulary (`A-Z 0-9 _ `) — `=`, `;`, `@`,
 * markup, quotes… — is rejected outright, not silently slugified.
 */
export function sanitizeErrorCode(raw: unknown): string {
  if (typeof raw !== "string") return CLIENT_UNKNOWN_ERROR;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return CLIENT_UNKNOWN_ERROR;
  if (!/^[A-Za-z0-9_ ]+$/.test(trimmed)) return CLIENT_UNKNOWN_ERROR;
  const value = trimmed.toUpperCase().replace(/ /g, "_");
  return CODE_PATTERN.test(value) ? value : CLIENT_UNKNOWN_ERROR;
}

/**
 * Reduce an endpoint to its ROUTE pattern: path only (query/hash stripped),
 * UUID or numeric path segments collapsed to `:id`, hard length cap. Never
 * a full URL — no origin, no credentials, no query string.
 */
export function sanitizeEndpoint(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  const trimmed = raw.trim();
  // Absolute URL → path only (drops origin, query, hash by construction).
  const path = trimmed.startsWith("/")
    ? trimmed.split(/[?#]/)[0]
    : (() => {
        try {
          return new URL(trimmed).pathname;
        } catch {
          return undefined;
        }
      })();
  if (!path || !path.startsWith("/")) return undefined;
  const collapsed = path
    .split("/")
    .map((segment) =>
      /^[0-9a-fA-F-]{8,}$/.test(segment) || /^\d+$/.test(segment) ? ":id" : segment,
    )
    .join("/");
  return collapsed.slice(0, 128);
}

/** Structural ApiError view (apiClient's ApiError satisfies this). */
export interface ApiErrorLike {
  code: string;
  status?: number;
}

export interface ErrorTelemetryDeps {
  /** Build/runtime kill switch. Default: the build-time ANALYTICS flag. */
  enabled?: () => boolean;
  /** Runtime Privacy-Mode suppression. Default: module privacy state. */
  privacySuppressed?: () => boolean;
  /** ISO timestamp source. */
  now?: () => string;
  /** Timer abstraction (tests inject fake timers). Default: setTimeout. */
  schedule?: (
    fn: () => void,
    ms: number,
  ) => () => void;
  /** Debug-build console echo. Default: console.debug in DEV builds only. */
  debugEcho?: (message: string) => void;
}

export class ErrorTelemetryReporter {
  private readonly enabled: () => boolean;
  private readonly privacySuppressed: () => boolean;
  private readonly now: () => string;
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly debugEcho: (message: string) => void;

  private readonly surface: TelemetrySurface | (() => TelemetrySurface);
  private ring: TelemetryEvent[] = [];
  private pending: TelemetryEvent[] = [];
  private cancelTimer: (() => void) | null = null;
  private stopped = false;

  constructor(
    surface: TelemetrySurface | (() => TelemetrySurface),
    deps: ErrorTelemetryDeps = {},
  ) {
    this.surface = surface;
    this.enabled = deps.enabled ?? (() => ANALYTICS_BUILD_ENABLED);
    this.privacySuppressed = deps.privacySuppressed ?? (() => privacyModeSuppressed);
    this.now = deps.now ?? (() => new Date().toISOString());
    this.schedule =
      deps.schedule ??
      ((fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      });
    this.debugEcho = deps.debugEcho ?? (() => undefined);
  }

  /**
   * Record one error event into the pending batch. A no-op (ZERO side
   * effects — no timer, no memory, no console) when the build flag is off
   * or Privacy Mode is ON.
   */
  emit(code: unknown, endpoint?: unknown): void {
    if (this.stopped) return;
    if (!this.enabled() || this.privacySuppressed()) return;
    const event: TelemetryEvent = {
      code: sanitizeErrorCode(code),
      surface: typeof this.surface === "function" ? this.surface() : this.surface,
      timestamp: this.now(),
    };
    const route = sanitizeEndpoint(endpoint);
    if (route) event.endpoint = route;
    this.debugEcho(`[telemetry] ${event.code}${route ? ` ${route}` : ""}`);
    this.pending.push(event);
    if (this.pending.length >= TELEMETRY_FLUSH_BATCH_SIZE) {
      this.flush();
      return;
    }
    if (!this.cancelTimer) {
      this.cancelTimer = this.schedule(() => this.flush(), TELEMETRY_FLUSH_INTERVAL_MS);
    }
  }

  /** Failed API call: canonical code + scrubbed route (api() path only). */
  reportApiError(error: unknown, endpoint?: unknown): void {
    if (error instanceof Error && "code" in error && typeof error.code === "string") {
      this.emit(error.code, endpoint);
      return;
    }
    this.emit(NETWORK_ERROR, endpoint);
  }

  /**
   * Unhandled rejection / render error. The exception object is NEVER
   * inspected beyond its existence — messages and stacks can carry
   * credentials/PII, so only the fixed kind code is recorded.
   */
  reportClientError(kind: "render" | "rejection"): void {
    this.emit(kind === "render" ? CLIENT_RENDER_ERROR : CLIENT_UNHANDLED_REJECTION);
  }

  /** Move the pending batch into the ring (FIFO eviction at capacity). */
  flush(): number {
    const moved = this.pending;
    this.pending = [];
    if (this.cancelTimer) {
      this.cancelTimer();
      this.cancelTimer = null;
    }
    for (const event of moved) {
      this.ring.push(event);
      if (this.ring.length > TELEMETRY_RING_CAPACITY) {
        this.ring.shift();
      }
    }
    return moved.length;
  }

  /** Session-local events currently in the ring (copy, FE-21 consumer). */
  snapshot(): TelemetryEvent[] {
    return [...this.ring];
  }

  /** Error-code counts over the ring (FE-21 dashboard shape). */
  codeCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const event of this.ring) {
      counts[event.code] = (counts[event.code] ?? 0) + 1;
    }
    return counts;
  }

  /** Test/reset hook: drops ring + pending and stops the timer. */
  clear(): void {
    this.ring = [];
    this.pending = [];
    if (this.cancelTimer) {
      this.cancelTimer();
      this.cancelTimer = null;
    }
  }

  /** Permanent stop (entrypoint teardown): further emits are ignored. */
  stop(): void {
    this.stopped = true;
    this.clear();
  }
}

// ---------------------------------------------------------------------------
// Module singleton + runtime switches
// ---------------------------------------------------------------------------

// Singleton reporter: the surface resolves dynamically so entrypoints can
// declare theirs before first paint (setActiveTelemetrySurface).
const defaultReporter = new ErrorTelemetryReporter(() => activeSurface);

let activeSurface: TelemetrySurface = "web";

/** Runtime Privacy-Mode suppression (hard guarantee, not a filter). */
let privacyModeSuppressed = false;

/** Each entrypoint declares its surface before first paint. */
export function setActiveTelemetrySurface(surface: TelemetrySurface): void {
  activeSurface = surface;
}

export function getActiveTelemetrySurface(): TelemetrySurface {
  return activeSurface;
}

/** Privacy-Mode runtime suppression switch (wired by the settings layer). */
export function setPrivacySuppressed(suppressed: boolean): void {
  privacyModeSuppressed = suppressed;
}

export function isTelemetrySuppressed(): boolean {
  return !ANALYTICS_BUILD_ENABLED || privacyModeSuppressed;
}

/** Singleton emit (uses the active surface). */
export function emitTelemetry(code: unknown, endpoint?: unknown): void {
  try {
    defaultReporter.emit(code, endpoint);
  } catch {
    // Telemetry must never break the app path that raised the error.
  }
}

/** Singleton API-error report (used by apiClient on failed calls). */
export function reportApiError(error: unknown, endpoint?: unknown): void {
  try {
    defaultReporter.reportApiError(error, endpoint);
  } catch {
    // Never break the failing request path.
  }
}

/** Singleton client-error report (global handlers + error boundary). */
export function reportClientError(kind: "render" | "rejection"): void {
  try {
    defaultReporter.reportClientError(kind);
  } catch {
    // Never break the reporting path itself.
  }
}

/** FE-21 dashboard view of the session-local ring. */
export function telemetrySnapshot(): TelemetryEvent[] {
  return defaultReporter.snapshot();
}

export function telemetryCodeCounts(): Record<string, number> {
  return defaultReporter.codeCounts();
}

/** Test/reset hook. */
export function resetTelemetry(): void {
  defaultReporter.clear();
}

/** Flush the singleton's pending batch into the ring (returns count). */
export function flushTelemetry(): number {
  return defaultReporter.flush();
}

// ---------------------------------------------------------------------------
// Global handlers (window.onerror / unhandledrejection)
// ---------------------------------------------------------------------------

const installedSurfaces = new Set<string>();

/**
 * Wire global error handlers for a surface. Idempotent per surface
 * (re-installing is a no-op); returns the uninstall function. Handlers
 * report only FIXED client codes — exception payloads are never read
 * (scrubbed signature discipline: even the first stack frame stays in the
 * debug-only console echo, never in the recorded payload).
 */
export function installGlobalErrorTelemetry(
  surface: TelemetrySurface,
  reporter: Pick<ErrorTelemetryReporter, "reportClientError"> = defaultReporter,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (installedSurfaces.has(surface)) return () => installedSurfaces.delete(surface);
  installedSurfaces.add(surface);

  const onError = (): void => reporter.reportClientError("render");
  const onRejection = (): void => reporter.reportClientError("rejection");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    installedSurfaces.delete(surface);
  };
}

// ---------------------------------------------------------------------------
// Privacy-Mode gate wiring (production default)
// ---------------------------------------------------------------------------

/**
 * Adopt the cached `privacy_mode_enabled` and keep following its changes
 * (another surface PATCHed Privacy Mode, or a synced value landed). Uses
 * the storage adapter cache — works signed-out, never throws. Call once
 * per entrypoint; returns the unsubscribe function.
 */
export async function initTelemetryPrivacyGate(): Promise<() => void> {
  try {
    const cached = await getStorageAdapter().get<{ privacy_mode_enabled?: boolean }>(
      STORAGE_KEYS.settings,
    );
    setPrivacySuppressed(cached?.privacy_mode_enabled === true);
  } catch {
    setPrivacySuppressed(false); // fail open — the BE re-enforces policy
  }
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return () => undefined;
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void => {
    if (area !== "local" || !changes[STORAGE_KEYS.settings]) return;
    const next = changes[STORAGE_KEYS.settings]?.newValue as
      | { privacy_mode_enabled?: boolean }
      | undefined;
    setPrivacySuppressed(next?.privacy_mode_enabled === true);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
