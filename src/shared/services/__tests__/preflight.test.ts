/**
 * Pre-flight orchestration tests (FE-16) — the BE scan is authoritative,
 * chunks never skip remainders, and EVERY failure path FAILS CLOSED (D3):
 * an unreachable / 5xx scan blocks the send. `api` is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly body: { detail: string; code: string };
    constructor(status: number, body: { detail: string; code: string }) {
      super(body.detail);
      this.status = status;
      this.code = body.code;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { api, ApiError } from "@/shared/services/apiClient";
import { preFlightScan } from "@/shared/services/preflight";

const apiMock = vi.mocked(api);

beforeEach(() => {
  apiMock.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const CLEAN = [
  { label: "prompt" as const, content: "Giải thích đoạn này", editable: true },
  { label: "page" as const, content: "Nội dung bài viết bình thường", editable: false },
];

describe("preFlightScan", () => {
  it("passes when the BE scan is clean", async () => {
    apiMock.mockResolvedValue({
      is_sensitive: false,
      detected_types: [],
      redacted_preview: "",
      blocked_by_policy: false,
    });
    await expect(preFlightScan(CLEAN)).resolves.toEqual({ kind: "pass" });
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect((apiMock.mock.calls[0] as unknown[])[0]).toBe("/ai/check-sensitive");
  });

  it("client hit blocks instantly and still fetches the BE preview", async () => {
    apiMock.mockResolvedValue({
      is_sensitive: true,
      detected_types: ["credential"],
      redacted_preview: "sk-****…12 found in text",
      blocked_by_policy: true,
    });
    const outcome = await preFlightScan([
      { label: "prompt", content: "dán key sk-abc123def456ghi789jkl12 vào đây", editable: true },
    ]);
    expect(outcome).toMatchObject({
      kind: "be-blocked",
      redactedPreview: "sk-****…12 found in text",
      hasEditableMatch: true,
    });
    expect(outcome.kind !== "pass" && "matches" in outcome && outcome.matches.length > 0).toBe(true);
  });

  it("BE-only detection blocks WITHOUT an editable path (strong variant)", async () => {
    apiMock.mockResolvedValue({
      is_sensitive: true,
      detected_types: ["pii"],
      redacted_preview: "SSN-like pattern found",
      blocked_by_policy: false,
    });
    const outcome = await preFlightScan([
      { label: "prompt", content: "câu hỏi vô hại", editable: true },
      { label: "page", content: "trang chứa 123-45-6789", editable: false },
    ]);
    expect(outcome).toMatchObject({ kind: "be-blocked", hasEditableMatch: false });
  });

  it("FAILS CLOSED when the scan endpoint is unreachable (D3, never fail-open)", async () => {
    apiMock.mockRejectedValue(new TypeError("fetch failed"));
    const outcome = await preFlightScan(CLEAN);
    expect(outcome).toMatchObject({ kind: "unavailable" });
  });

  it("FAILS CLOSED on a 5xx from the scan endpoint", async () => {
    apiMock.mockRejectedValue(
      new ApiError(503, { detail: "down", code: "SERVICE_UNAVAILABLE" }),
    );
    await expect(preFlightScan(CLEAN)).resolves.toMatchObject({ kind: "unavailable" });
  });

  it("chunks oversized text and never skips the remainder", async () => {
    apiMock.mockResolvedValue({
      is_sensitive: false,
      detected_types: [],
      redacted_preview: "",
      blocked_by_policy: false,
    });
    const big = "a".repeat(150_000) + "b".repeat(40_000); // 190k → 2 chunks
    await preFlightScan([{ label: "page", content: big, editable: false }]);
    expect(apiMock).toHaveBeenCalledTimes(2);
    const secondText = (apiMock.mock.calls[1] as [string, { json: { text: string } }])[1].json.text;
    expect(secondText).toHaveLength(40_000); // remainder sent in full
  });

  it("passes with NO outbound parts at all (nothing to scan)", async () => {
    await expect(preFlightScan([{ label: "page", content: null, editable: false }])).resolves.toEqual(
      { kind: "pass" },
    );
    expect(apiMock).not.toHaveBeenCalled();
  });
});
