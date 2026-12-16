import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@extension": fileURLToPath(new URL("./src/extension", import.meta.url)),
      "@web": fileURLToPath(new URL("./src/web", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    setupFiles: ["src/tests/setup.ts"],
    // jsdom suites are CPU-heavy: one worker per core starves the event loop
    // on small machines and makes unrelated files time out at random. Half the
    // cores keeps the run stable locally and still parallel on CI.
    maxWorkers: "50%",
    // K4: tests never depend on a developer's `.env` — a fresh clone without
    // one used to fail the popup/OAuth suites. Fixed, non-secret values for
    // every VITE_* variable the code reads; a test that needs another value
    // overrides it with vi.stubEnv.
    env: {
      VITE_API_BASE_URL: "http://localhost:8000",
      VITE_AI_STREAM_ENDPOINT: "/api/v1/ai/stream",
      VITE_WEB_PORTAL_URL: "http://localhost:5174",
      VITE_ENABLE_ANALYTICS: "false",
      VITE_GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
      VITE_GITHUB_CLIENT_ID: "test-github-client-id",
    },
    coverage: {
      provider: "v8",
      // FE-23 acceptance: coverage ≥80% applies to SERVICES, UTILITIES and
      // STORES (src/shared/**) — page shells, content-script entry
      // orchestrators and portal pages are exercised by their own suites
      // and the smoke script, not by this threshold.
      include: ["src/shared/**"],
      exclude: [
        // Test files and harnesses are not coverage subjects.
        "src/**/*.test.{ts,tsx}",
        "src/tests/**",
        // Type-only modules carry no runtime logic to cover.
        "src/**/*.d.ts",
      ],
      thresholds: {
        // Acceptance: ≥80% across services, utilities and stores.
        lines: 80,
        functions: 80,
        statements: 80,
        branches: 70,
      },
    },
  },
});
