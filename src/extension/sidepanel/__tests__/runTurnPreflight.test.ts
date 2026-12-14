/**
 * runTurn pre-flight gate tests (FE-16) — a blocked request appends NO
 * turns and fires NO stream; Override re-dispatches once with
 * `bypass_protection: true`; the domain blacklist is never bypassable;
 * an unavailable scan fails closed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const streamAIMock = vi.fn<(payload: unknown, signal: AbortSignal, onEvent: (e: StreamEvent) => void) => Promise<void>>();
const preFlightScanMock = vi.fn<() => Promise<PreflightOutcome>>();
const masterEnabledMock = vi.fn(async () => true);

vi.mock("@/shared/services/sseStreamReader", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    streamAI: (payload: unknown, signal: AbortSignal, onEvent: (e: StreamEvent) => void) =>
      streamAIMock(payload, signal, onEvent),
  };
});
vi.mock("@/shared/services/preflight", () => ({
  preFlightScan: (...args: unknown[]) => preFlightScanMock(...(args as [])),
  redactedPreviewFor: vi.fn(async () => "sk-****…12 found in text"),
  CHECK_SENSITIVE_MAX_CHARS: 150_000,
}));
vi.mock("@/shared/services/masterSwitch", () => ({
  getMasterEnabled: () => masterEnabledMock(),
  subscribeMasterEnabled: vi.fn(() => () => undefined),
}));

import { runTurn } from "@/extension/sidepanel/streamRunner";
import type { PreflightOutcome } from "@/shared/services/preflight";
import { useChatStore } from "@/shared/stores/useChatStore";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import type { StreamEvent } from "@/shared/types/ai";

const PARAMS = {
  sessionId: "session-1",
  tabId: 7,
  prompt: "Giải thích đoạn này",
  pageUrl: "https://a.example/post",
  pageTitle: "Post",
  pageContent: "Nội dung bài viết…",
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  privacyMode: false,
};

beforeEach(() => {
  useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
  usePreflightStore.setState({ block: null });
  useSettingsStore.setState({ settings: null });
  streamAIMock.mockReset();
  streamAIMock.mockResolvedValue(undefined);
  preFlightScanMock.mockReset();
  preFlightScanMock.mockImplementation(async () => ({ kind: "pass" as const }));
  masterEnabledMock.mockResolvedValue(true);
});

describe("runTurn pre-flight gate (FE-16)", () => {
  it("sensitive prompt: NO turn appended, NO stream, modal block recorded", async () => {
    preFlightScanMock.mockResolvedValue({
      kind: "client-blocked",
      matches: [{ type: "api-key", snippet: "…", redacted: "sk-****…12", index: 0, length: 26 }],
      hasEditableMatch: true,
    });
    await runTurn({ ...PARAMS });

    expect(streamAIMock).not.toHaveBeenCalled();
    const conversation = useChatStore.getState().conversations["session-1"];
    expect(conversation?.turns.length ?? 0).toBe(0); // nothing appended
    const block = usePreflightStore.getState().block;
    expect(block?.kind).toBe("sensitive");
    if (block?.kind === "sensitive") {
      expect(block.source).toBe("chat");
      expect(block.editable).toBe(true);
      expect(block.editRange).toEqual({ start: 0, end: 26 });
    }
  });

  it("Override re-dispatches ONCE with bypass_protection: true (explicit click)", async () => {
    preFlightScanMock.mockResolvedValueOnce({
      kind: "client-blocked",
      matches: [],
      hasEditableMatch: true,
    });
    await runTurn({ ...PARAMS });
    const block = usePreflightStore.getState().block;
    expect(block?.kind).toBe("sensitive");

    // Next scan passes (bypass skips the rescan entirely).
    preFlightScanMock.mockResolvedValue({ kind: "pass" });
    if (block?.kind === "sensitive") block.retry();
    await vi.waitFor(() => {
      expect(streamAIMock).toHaveBeenCalledTimes(1);
    });
    const payload = streamAIMock.mock.calls[0][0] as { bypass_protection?: boolean };
    expect(payload.bypass_protection).toBe(true);
    // The retry appended the turn rows exactly once.
    expect(useChatStore.getState().conversations["session-1"].turns.length).toBe(2);
  });

  it("blacklisted domain blocks BEFORE the scan and is NOT bypassable", async () => {
    useSettingsStore.setState({
      settings: {
        id: "s",
        default_provider: null,
        default_model: "m",
        target_language: "vi",
        ui_language: "vi",
        explanation_level: "simple",
        accessibility_profile: {} as never,
        proactive_assistance_enabled: true,
        proactive_sensitivity: "low",
        data_protection_mode: false,
        privacy_mode_enabled: false,
        personalization_consent: false,
        persona: "general",
        dwell_tracking_enabled: true,
        gaze_assist_enabled: false,
        blacklisted_domains: ["a.example"],
      } as never,
    });
    await runTurn({ ...PARAMS, bypassProtection: true }); // even with override

    expect(preFlightScanMock).not.toHaveBeenCalled(); // domain gate first
    expect(streamAIMock).not.toHaveBeenCalled();
    expect(usePreflightStore.getState().block?.kind).toBe("domain");
  });

  it("unavailable scan FAILS CLOSED — no stream, no turns, notice recorded", async () => {
    preFlightScanMock.mockResolvedValue({
      kind: "unavailable",
      detail: "Kiểm tra bảo mật tạm thời không khả dụng.",
    });
    await runTurn({ ...PARAMS });

    expect(streamAIMock).not.toHaveBeenCalled();
    expect(useChatStore.getState().conversations["session-1"]?.turns.length ?? 0).toBe(0);
    expect(usePreflightStore.getState().block?.kind).toBe("unavailable");
  });

  it("clean pass streams normally (payload carries no bypass flag)", async () => {
    await runTurn({ ...PARAMS });
    await vi.waitFor(() => {
      expect(streamAIMock).toHaveBeenCalledTimes(1);
    });
    const payload = streamAIMock.mock.calls[0][0] as { bypass_protection?: boolean };
    expect(payload.bypass_protection).toBeUndefined();
  });
});
