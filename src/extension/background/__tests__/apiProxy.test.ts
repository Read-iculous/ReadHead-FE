/**
 * B2 — the worker proxy only forwards requests to the ReadHead API
 * (build-time origin or the active profile's server, under /api/v1/).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const identityMock = vi.hoisted(() => ({
  current: null as { userId: string; apiOrigin?: string } | null,
}));

vi.mock("@/shared/services/identity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/services/identity")>();
  return { ...actual, currentIdentity: vi.fn(async () => identityMock.current) };
});

import {
  isAllowedProxyTarget,
  PROXY_TARGET_REFUSED,
  proxyApi,
  registerSseProxy,
} from "@/extension/background/apiProxy";

const fetchMock = vi.fn();

beforeEach(() => {
  identityMock.current = { userId: "00000000-0000-4000-8000-000000000001" };
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isAllowedProxyTarget", () => {
  it("allows API paths on the build-time origin", async () => {
    expect(await isAllowedProxyTarget("http://localhost:8000/api/v1/users/me")).toBe(true);
    expect(await isAllowedProxyTarget("http://localhost:8000/api/v1/ai/stream")).toBe(true);
  });

  it("allows the active profile's own server", async () => {
    identityMock.current = {
      userId: "00000000-0000-4000-8000-000000000001",
      apiOrigin: "https://shared.example.com",
    };
    expect(await isAllowedProxyTarget("https://shared.example.com/api/v1/users/me")).toBe(true);
  });

  it("refuses other origins, non-API paths, credentials and non-http schemes", async () => {
    const refused = [
      "https://evil.example.com/api/v1/users/me",
      "http://localhost:8001/api/v1/users/me",
      "http://localhost:8000/docs",
      "http://localhost:8000/api/v2/users/me",
      "http://user:pass@localhost:8000/api/v1/users/me",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "not a url",
    ];
    for (const url of refused) {
      expect(await isAllowedProxyTarget(url), url).toBe(false);
    }
  });

  it("falls back to the build-time origin when the profile origin is malformed", async () => {
    identityMock.current = {
      userId: "00000000-0000-4000-8000-000000000001",
      apiOrigin: "not a url",
    };
    expect(await isAllowedProxyTarget("http://localhost:8000/api/v1/users/me")).toBe(true);
  });
});

describe("proxyApi", () => {
  it("forwards an allowed request", async () => {
    const result = await proxyApi({
      method: "GET",
      url: "http://localhost:8000/api/v1/users/me",
      headers: {},
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(200);
  });

  it("refuses a foreign URL without fetching", async () => {
    await expect(
      proxyApi({ method: "GET", url: "https://evil.example.com/steal", headers: {} }),
    ).rejects.toThrow(PROXY_TARGET_REFUSED);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("registerSseProxy", () => {
  it("posts an error and never fetches for a foreign URL", async () => {
    let onConnect: ((port: unknown) => void) | undefined;
    vi.stubGlobal("chrome", {
      runtime: { onConnect: { addListener: (fn: (port: unknown) => void) => (onConnect = fn) } },
    });
    registerSseProxy();

    let onMessage: ((raw: unknown) => void) | undefined;
    const posted: unknown[] = [];
    onConnect?.({
      name: "sse-proxy",
      onMessage: { addListener: (fn: (raw: unknown) => void) => (onMessage = fn) },
      onDisconnect: { addListener: () => undefined },
      postMessage: (message: unknown) => posted.push(message),
    });
    onMessage?.({ method: "POST", url: "https://evil.example.com/x", headers: {} });

    await vi.waitFor(() => expect(posted).toEqual([{ error: PROXY_TARGET_REFUSED }]));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
