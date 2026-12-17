/**
 * F04 probe batch C (2026-12-14): `crypto.randomUUID` is secure-context-only
 * — on plain http:// pages quick actions crashed before any stream started.
 * randomUUID() must fall back to a getRandomValues v4 generator there.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "@/shared/utils/uuid";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomUUID secure-context fallback (F04)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses crypto.randomUUID when available (secure contexts, modern jsdom)", () => {
    expect(randomUUID()).toMatch(V4);
  });

  it("falls back to a valid v4 UUID when crypto.randomUUID is missing (http:// pages)", () => {
    const realGetRandomValues = crypto.getRandomValues.bind(crypto);
    // Simulate a non-secure context: no randomUUID on crypto.
    vi.stubGlobal("crypto", { getRandomValues: realGetRandomValues } as unknown as Crypto);
    const a = randomUUID();
    const b = randomUUID();
    expect(a).toMatch(V4);
    expect(b).toMatch(V4);
    expect(a).not.toBe(b);
  });

  it("produces unique ids under load on the fallback path", () => {
    const realGetRandomValues = crypto.getRandomValues.bind(crypto);
    vi.stubGlobal("crypto", { getRandomValues: realGetRandomValues } as unknown as Crypto);
    const ids = new Set(Array.from({ length: 200 }, () => randomUUID()));
    expect(ids.size).toBe(200);
  });
});
