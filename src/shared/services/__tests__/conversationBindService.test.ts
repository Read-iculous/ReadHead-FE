/**
 * FE-35 — conversationBindService: outcome mapping for
 * `POST /ai/conversations/{id}/bind` (never throws, never forces) and the
 * message backfill mapping into panel ChatTurns.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    readonly body: { detail: string; code: string; field?: string | null; [key: string]: unknown };
    constructor(
      status: number,
      body: { detail: string; code: string; field?: string | null; [key: string]: unknown },
    ) {
      super(body.detail);
      this.status = status;
      this.code = body.code;
      this.field = body.field ?? null;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { bindConversation, loadRecentMessages } from "@/shared/services/conversationBindService";
import { api } from "@/shared/services/apiClient";

const apiMock = vi.mocked(api);

beforeEach(() => {
  apiMock.mockReset();
});

describe("bindConversation outcome mapping", () => {
  it("200 → bound with the response conversation id", async () => {
    apiMock.mockResolvedValue({
      conversation_id: "conv-1",
      reading_session_id: "sess-2",
      is_bound: true,
    });

    const outcome = await bindConversation({
      conversationId: "conv-1",
      readingSessionId: "sess-2",
      pageUrl: "https://example.com/article",
    });

    expect(outcome).toEqual({ kind: "bound", conversationId: "conv-1" });
    expect(apiMock).toHaveBeenCalledWith("/ai/conversations/conv-1/bind", {
      method: "POST",
      json: { reading_session_id: "sess-2", page_url: "https://example.com/article" },
    });
  });

  it("400 TAB_CONTEXT_MISMATCH → mismatch — the page_url is NEVER altered to force a match", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    apiMock.mockRejectedValue(
      new (ApiError as unknown as new (status: number, body: { code: string; detail: string }) => Error)(
        400,
        { code: "TAB_CONTEXT_MISMATCH", detail: "URL mismatch" },
      ),
    );

    const outcome = await bindConversation({
      conversationId: "conv-1",
      readingSessionId: "sess-2",
      pageUrl: "https://example.com/original-url",
    });

    expect(outcome).toEqual({ kind: "mismatch" });
    // The acceptance: auto-rebind never rewrites page_url to force a match.
    const call = apiMock.mock.calls[0];
    expect((call[1] as { json: { page_url: string } }).json.page_url).toBe(
      "https://example.com/original-url",
    );
  });

  it("409 CONVERSATION_BUSY → busy; 503 SERVICE_DEGRADED → degraded; 404 → not-found", async () => {
    const { ApiError } = await import("@/shared/services/apiClient");
    const err = (code: string) =>
      new (ApiError as unknown as new (status: number, body: { code: string; detail: string }) => Error)(
        400,
        { code, detail: code },
      );

    apiMock.mockRejectedValueOnce(err("CONVERSATION_BUSY"));
    apiMock.mockRejectedValueOnce(err("SERVICE_DEGRADED"));
    apiMock.mockRejectedValueOnce(err("CONVERSATION_NOT_FOUND"));

    const input = { conversationId: "c", readingSessionId: "s", pageUrl: "https://e.com/p" };
    await expect(bindConversation(input)).resolves.toEqual({ kind: "busy" });
    await expect(bindConversation(input)).resolves.toEqual({ kind: "degraded" });
    await expect(bindConversation(input)).resolves.toEqual({ kind: "not-found" });
  });

  it("network failure / unknown error → unreachable (never throws)", async () => {
    apiMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    apiMock.mockRejectedValueOnce(
      new (await import("@/shared/services/apiClient")).ApiError(500, {
        code: "INTERNAL_ERROR",
        detail: "boom",
      }),
    );

    const input = { conversationId: "c", readingSessionId: "s", pageUrl: "https://e.com/p" };
    await expect(bindConversation(input)).resolves.toEqual({ kind: "unreachable" });
    await expect(bindConversation(input)).resolves.toEqual({ kind: "unreachable" });
  });

  it("guards empty inputs → unreachable without an API call", async () => {
    await expect(
      bindConversation({ conversationId: "", readingSessionId: "s", pageUrl: "https://e.com" }),
    ).resolves.toEqual({ kind: "unreachable" });
    expect(apiMock).not.toHaveBeenCalled();
  });
});

describe("loadRecentMessages backfill mapping", () => {
  it("maps the newest page (desc) into CHRONOLOGICAL ChatTurns", async () => {
    apiMock.mockResolvedValue({
      items: [
        {
          id: "m3",
          sender_role: "assistant",
          content: "Phản hồi mới nhất",
          provider_used: "openai",
          model_used: "gpt-4o-mini",
          created_at: "2026-12-08T03:00:00Z",
        },
        {
          id: "m2",
          sender_role: "user",
          content: "Câu hỏi thứ hai",
          provider_used: null,
          model_used: null,
          created_at: "2026-12-08T02:00:00Z",
        },
        {
          id: "m1",
          sender_role: "user",
          content: "Câu hỏi đầu tiên",
          provider_used: null,
          model_used: null,
          created_at: "2026-12-08T01:00:00Z",
        },
      ],
    });

    const turns = await loadRecentMessages("conv-1");
    expect(turns).not.toBeNull();
    expect(turns!.map((turn) => turn.id)).toEqual(["m1", "m2", "m3"]);
    expect(turns![0]).toMatchObject({ role: "user", text: "Câu hỏi đầu tiên", streaming: false });
    expect(turns![2]).toMatchObject({
      role: "assistant",
      text: "Phản hồi mới nhất",
      provider: "openai",
      model: "gpt-4o-mini",
    });
    expect(apiMock).toHaveBeenCalledWith(
      "/conversations/conv-1/messages?page=1&page_size=50&order=desc",
    );
  });

  it("unknown sender roles map to assistant; failures return null", async () => {
    apiMock.mockResolvedValueOnce({
      items: [{ id: "m1", sender_role: "system", content: "x", provider_used: null, model_used: null, created_at: "t" }],
    });
    const turns = await loadRecentMessages("conv-1");
    expect(turns![0].role).toBe("assistant");

    apiMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(loadRecentMessages("conv-1")).resolves.toBeNull();
  });
});
