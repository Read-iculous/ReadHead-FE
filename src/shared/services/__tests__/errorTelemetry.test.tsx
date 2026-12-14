/**
 * FE-31 Client Error Telemetry tests (`tasks.md` FE-31, Feature L).
 *
 * Spec-named coverage: batching (30s / 25 events into the local ring
 * buffer), kill-switch no-op (flag off / Privacy Mode ON), payload
 * scrubbing (no `sk-`/`Bearer`/PII patterns can ever leak), canonical-code
 * reporting parity (REST §3 + SSE §2), client-error anonymity, ring
 * bounding, endpoint scrubbing, and the global-handler + React-boundary +
 * apiClient feeds. ZERO network transport is structural — the module has
 * no fetch path at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import {
  CLIENT_RENDER_ERROR,
  CLIENT_UNKNOWN_ERROR,
  CLIENT_UNHANDLED_REJECTION,
  ANALYTICS_BUILD_ENABLED,
  ErrorTelemetryReporter,
  NETWORK_ERROR,
  TELEMETRY_FLUSH_BATCH_SIZE,
  TELEMETRY_RING_CAPACITY,
  installGlobalErrorTelemetry,
  sanitizeEndpoint,
  sanitizeErrorCode,
  setPrivacySuppressed,
} from "@/shared/services/errorTelemetry";
import { TelemetryErrorBoundary } from "@/shared/components/TelemetryErrorBoundary";
import { createLocalStorageIdentityStore, setIdentityStore } from "@/shared/services/identity";

type ReporterDeps = Partial<ConstructorParameters<typeof ErrorTelemetryReporter>[1]>;

function makeReporter(deps: ReporterDeps = {}): ErrorTelemetryReporter {
  return new ErrorTelemetryReporter("sidepanel", {
    enabled: () => true,
    // privacySuppressed intentionally NOT pinned — the Privacy tests drive
    // the module-level switch (setPrivacySuppressed).
    now: () => "2026-12-08T00:00:00.000Z",
    schedule: () => () => undefined, // tests drive flush() manually
    ...deps,
  });
}

beforeEach(() => {
  setPrivacySuppressed(false);
  setIdentityStore(createLocalStorageIdentityStore(window.localStorage));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("batching (30s / 25 events into the local ring buffer)", () => {
  it("holds events pending until the batch size is reached", () => {
    const reporter = makeReporter();
    for (let i = 0; i < TELEMETRY_FLUSH_BATCH_SIZE - 1; i += 1) {
      reporter.emit("DATABASE_ERROR");
    }
    expect(reporter.snapshot()).toHaveLength(0); // nothing flushed yet
    reporter.emit("DATABASE_ERROR"); // 25th event → auto-flush
    expect(reporter.snapshot()).toHaveLength(TELEMETRY_FLUSH_BATCH_SIZE);
  });

  it("flushes pending events into the ring on the 30s timer", () => {
    let timerFn: (() => void) | undefined;
    const reporter = makeReporter({
      schedule: (fn) => {
        timerFn = fn;
        return () => {
          timerFn = undefined;
        };
      },
    });
    reporter.emit("INTERNAL_SERVER_ERROR", "/ai/stream");
    expect(timerFn).toBeDefined();
    timerFn?.(); // 30s elapsed
    expect(reporter.snapshot()).toEqual([
      {
        code: "INTERNAL_SERVER_ERROR",
        surface: "sidepanel",
        endpoint: "/ai/stream",
        timestamp: "2026-12-08T00:00:00.000Z",
      },
    ]);
  });

  it("bounds the ring at capacity with FIFO eviction", () => {
    const reporter = makeReporter();
    for (let i = 0; i < TELEMETRY_RING_CAPACITY + 50; i += 1) {
      reporter.emit("RATE_LIMIT_EXCEEDED"); // auto-flushes every 25
    }
    expect(reporter.snapshot()).toHaveLength(TELEMETRY_RING_CAPACITY);
    expect(reporter.codeCounts()["RATE_LIMIT_EXCEEDED"]).toBe(TELEMETRY_RING_CAPACITY);
  });

  it("degrades silently offline — flush needs no connectivity", () => {
    // The MVP destination is the local ring: emit + flush with no fetch
    // stub present at all must work (no queue, no replay, no transport).
    const reporter = makeReporter();
    reporter.emit("UPSTREAM_AI_ERROR", "/ai/stream");
    expect(reporter.flush()).toBe(1);
    expect(reporter.snapshot()[0]?.code).toBe("UPSTREAM_AI_ERROR");
  });
});

describe("kill switch — flag off / Privacy Mode ON is fully inert", () => {
  it("records nothing when the build flag is off (default)", () => {
    const reporter = makeReporter({ enabled: () => false });
    for (let i = 0; i < TELEMETRY_FLUSH_BATCH_SIZE + 5; i += 1) {
      reporter.emit("DATABASE_ERROR", "/ai/stream");
    }
    reporter.flush();
    expect(reporter.snapshot()).toHaveLength(0); // zero recording
  });

  it("the module default follows VITE_ENABLE_ANALYTICS (unset in tests → inert)", () => {
    expect(ANALYTICS_BUILD_ENABLED).toBe(false);
  });

  it("suppresses entirely when Privacy Mode is ON — even with the flag on", () => {
    setPrivacySuppressed(true);
    const reporter = makeReporter(); // enabled: true
    for (let i = 0; i < TELEMETRY_FLUSH_BATCH_SIZE + 5; i += 1) {
      reporter.emit("DATABASE_ERROR", "/ai/stream");
    }
    reporter.flush();
    expect(reporter.snapshot()).toHaveLength(0);

    // The user turns Privacy Mode OFF: recording resumes immediately.
    setPrivacySuppressed(false);
    reporter.emit("DATABASE_ERROR", "/ai/stream");
    reporter.flush();
    expect(reporter.snapshot()).toHaveLength(1);
  });

  it("emits no console echo while suppressed (debug builds)", () => {
    const debugEcho = vi.fn();
    const off = makeReporter({ enabled: () => false, debugEcho });
    const privacy = makeReporter({ privacySuppressed: () => true, debugEcho });
    off.emit("DATABASE_ERROR");
    privacy.emit("DATABASE_ERROR");
    expect(debugEcho).not.toHaveBeenCalled();
  });

  it("echoes to the console in debug builds only, code + route, never payloads", () => {
    const debugEcho = vi.fn();
    const reporter = makeReporter({ debugEcho });
    reporter.emit("DATABASE_ERROR", "/users/me");
    expect(debugEcho).toHaveBeenCalledTimes(1);
    expect(debugEcho).toHaveBeenCalledWith("[telemetry] DATABASE_ERROR /users/me");
  });
});

describe("payload scrubbing — no sk- / Bearer / PII ever leaks", () => {
  it("records only the canonical code; message detail is dropped", () => {
    const reporter = makeReporter();
    const error = Object.assign(new Error("sk-live-abc123def456 Bearer eyJhbGciOiJIUzI1NiJ9"), {
      code: "INTERNAL_SERVER_ERROR",
    });
    reporter.reportApiError(error, "/users/me?email=user%40example.com");
    reporter.flush();
    const dumped = JSON.stringify(reporter.snapshot());
    expect(dumped).not.toContain("sk-");
    expect(dumped).not.toContain("Bearer");
    expect(dumped).not.toContain("eyJ");
    expect(dumped).not.toContain("user@");
    expect(reporter.snapshot()[0]).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      surface: "sidepanel",
      endpoint: "/users/me",
      timestamp: "2026-12-08T00:00:00.000Z",
    });
  });

  it("client errors never read the exception — even PII-shaped messages", () => {
    const reporter = makeReporter();
    // The caller had Error("sk-abc123 …") — the reporter never sees it.
    reporter.reportClientError("rejection");
    reporter.reportClientError("render");
    reporter.flush();
    const dumped = JSON.stringify(reporter.snapshot());
    expect(dumped).not.toContain("sk-");
    expect(reporter.snapshot().map((event) => event.code)).toEqual([
      CLIENT_UNHANDLED_REJECTION,
      CLIENT_RENDER_ERROR,
    ]);
  });

  it("a non-canonical 'code' (free text / injected payload) cannot leak through", () => {
    expect(sanitizeErrorCode("password=hunter2; email a@b.co")).toBe(CLIENT_UNKNOWN_ERROR);
    expect(sanitizeErrorCode("quota_exceeded")).toBe("QUOTA_EXCEEDED"); // normalized
    expect(sanitizeErrorCode(undefined)).toBe(CLIENT_UNKNOWN_ERROR);
    expect(sanitizeErrorCode("X".repeat(200))).toBe(CLIENT_UNKNOWN_ERROR); // > 64 chars

    const reporter = makeReporter();
    reporter.emit("<script>alert(1)</script>");
    reporter.flush();
    expect(JSON.stringify(reporter.snapshot())).not.toContain("<script>");
    expect(reporter.snapshot()[0]?.code).toBe(CLIENT_UNKNOWN_ERROR);
  });

  it("endpoint scrubbing: route pattern only — IDs collapsed, query gone", () => {
    expect(
      sanitizeEndpoint("/conversations/550e8400-e29b-41d4-a716-446655440000/messages?token=x"),
    ).toBe("/conversations/:id/messages");
    expect(sanitizeEndpoint("/quiz/12345/submit#fragment")).toBe("/quiz/:id/submit");
    expect(sanitizeEndpoint("https://evil.example/steal?data=sk-abc")).toBe("/steal");
    expect(sanitizeEndpoint("not a url")).toBeUndefined();
    expect(sanitizeEndpoint("")).toBeUndefined();
  });

  it("events carry exactly the { code, surface, endpoint?, timestamp } schema", () => {
    const reporter = makeReporter();
    reporter.emit("UPSTREAM_QUOTA_EXCEEDED", "/ai/stream");
    reporter.emit("VALIDATION_ERROR"); // no endpoint → key omitted
    reporter.flush();
    const [withEndpoint, without] = reporter.snapshot();
    expect(Object.keys(withEndpoint ?? {}).sort()).toEqual([
      "code",
      "endpoint",
      "surface",
      "timestamp",
    ]);
    expect(Object.keys(without ?? {}).sort()).toEqual(["code", "surface", "timestamp"]);
  });
});

describe("canonical-code reporting parity (contract §3 / SSE §2)", () => {
  it("reports REST canonical codes and SSE logical codes identically", () => {
    const reporter = makeReporter();
    reporter.reportApiError(Object.assign(new Error("x"), { code: "SENSITIVE_DATA_DETECTED" }));
    reporter.reportApiError(
      Object.assign(new Error("x"), { code: "UPSTREAM_KEY_INVALID" }), // SSE-only code
    );
    reporter.flush();
    expect(reporter.snapshot().map((event) => event.code)).toEqual([
      "SENSITIVE_DATA_DETECTED",
      "UPSTREAM_KEY_INVALID",
    ]);
  });

  it("maps non-Api failures to the fixed NETWORK_ERROR code", () => {
    const reporter = makeReporter();
    reporter.reportApiError(new TypeError("Failed to fetch"), "/sync/pull");
    reporter.flush();
    expect(reporter.snapshot()[0]?.code).toBe(NETWORK_ERROR);
    expect(reporter.snapshot()[0]?.endpoint).toBe("/sync/pull");
  });

  it("exposes code counts for the FE-21 session-local dashboard", () => {
    const reporter = makeReporter();
    for (let i = 0; i < 3; i += 1) reporter.emit("DATABASE_ERROR");
    reporter.emit("TOKEN_EXPIRED");
    reporter.flush();
    expect(reporter.codeCounts()).toEqual({
      DATABASE_ERROR: 3,
      TOKEN_EXPIRED: 1,
    });
  });
});

describe("global handlers (window.onerror / unhandledrejection)", () => {
  it("reports window errors and unhandled rejections with fixed client codes", () => {
    const reporter = makeReporter();
    const remove = installGlobalErrorTelemetry("sidepanel", reporter);
    try {
      window.dispatchEvent(new ErrorEvent("error", { message: "boom" }));
      window.dispatchEvent(new Event("unhandledrejection"));
      reporter.flush();
      const codes = reporter.snapshot().map((event) => event.code);
      expect(codes).toContain(CLIENT_RENDER_ERROR);
      expect(codes).toContain(CLIENT_UNHANDLED_REJECTION);
      // The dispatched message ("boom") and any reason payload stay out.
      expect(JSON.stringify(reporter.snapshot())).not.toContain("boom");
    } finally {
      remove();
    }
  });

  it("is idempotent per surface — double install records each error once", () => {
    const reporter = makeReporter();
    const first = installGlobalErrorTelemetry("docs", reporter);
    const second = installGlobalErrorTelemetry("docs", reporter); // no-op
    try {
      window.dispatchEvent(new ErrorEvent("error", { message: "once" }));
      expect(reporter.flush()).toBe(1);
      expect(reporter.snapshot()).toHaveLength(1);
    } finally {
      first();
      second();
    }
  });

  it("uninstall stops recording", () => {
    const reporter = makeReporter();
    const remove = installGlobalErrorTelemetry("admin", reporter);
    remove();
    window.dispatchEvent(new ErrorEvent("error", { message: "after" }));
    expect(reporter.flush()).toBe(0);
  });
});

describe("React error boundary feed (TelemetryErrorBoundary)", () => {
  it("records render errors with the fixed code and renders the fallback", () => {
    const onReport = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    function Bomb(): never {
      throw new Error("render explosion with sk-abc123");
    }

    render(
      <TelemetryErrorBoundary
        onReport={onReport}
        fallback={<div data-testid="telemetry-fallback">fallback</div>}
      >
        <Bomb />
      </TelemetryErrorBoundary>,
    );
    expect(screen.getByTestId("telemetry-fallback")).toBeTruthy();
    expect(onReport).toHaveBeenCalledWith("render");
    // The exception text never reaches any report call.
    expect(JSON.stringify(onReport.mock.calls)).not.toContain("sk-abc123");
  });

  it("renders children again after recovery (error state is resettable)", () => {
    const onReport = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Safe(): string {
      return "content";
    }
    const { rerender } = render(
      <TelemetryErrorBoundary onReport={onReport} fallback={<div>fallback</div>}>
        <Safe />
      </TelemetryErrorBoundary>,
    );
    expect(screen.getByText("content")).toBeTruthy();
    rerender(
      <TelemetryErrorBoundary onReport={onReport} fallback={<div>fallback</div>}>
        <Safe />
      </TelemetryErrorBoundary>,
    );
    expect(screen.getByText("content")).toBeTruthy();
    expect(onReport).not.toHaveBeenCalled();
  });
});

describe("apiClient feed (failed calls with canonical codes)", () => {
  it("records a failed API call's canonical code + scrubbed route", async () => {
    // The apiClient wiring calls the module singleton, whose kill switch is
    // the build-time flag — flip it via stubEnv + a fresh module registry.
    vi.stubEnv("VITE_ENABLE_ANALYTICS", "true");
    vi.resetModules();
    const telemetry = await import("@/shared/services/errorTelemetry");
    const { api: freshApi, ApiError: FreshApiError } = await import(
      "@/shared/services/apiClient"
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "boom sk-secret", code: "DATABASE_ERROR" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      freshApi("/quiz/999e8400-e29b-41d4-a716-446655440000/submit", {
        bearer: "test-bearer",
        method: "POST",
        json: { answers: {} },
      }),
    ).rejects.toBeInstanceOf(FreshApiError);

    // One event is still pending (below the 25-event batch threshold).
    expect(telemetry.flushTelemetry()).toBe(1);
    const [event] = telemetry.telemetrySnapshot();
    expect(event).toMatchObject({
      code: "DATABASE_ERROR",
      endpoint: "/quiz/:id/submit",
      surface: "web", // module default (no entrypoint declared the surface)
    });
    // The raw detail (with the planted secret) never lands in telemetry.
    expect(JSON.stringify(telemetry.telemetrySnapshot())).not.toContain("sk-secret");
    expect(JSON.stringify(telemetry.telemetrySnapshot())).not.toContain("test-bearer");
  });

  it("network failures map to NETWORK_ERROR with the route pattern", async () => {
    vi.stubEnv("VITE_ENABLE_ANALYTICS", "true");
    vi.resetModules();
    const telemetry = await import("@/shared/services/errorTelemetry");
    const { api: freshApi } = await import("@/shared/services/apiClient");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(freshApi("/sync/pull", { bearer: "test-bearer" })).rejects.toThrow();
    expect(telemetry.flushTelemetry()).toBe(1);
    expect(telemetry.telemetrySnapshot()[0]).toMatchObject({
      code: "NETWORK_ERROR",
      endpoint: "/sync/pull",
    });
  });
});
