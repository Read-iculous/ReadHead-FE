import { afterEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import {
  activeRequest,
  readExtensionEnabled,
  setExtensionEnabled,
} from "./extensionPower";
import { api } from "./apiClient";
import { streamAI } from "./sseStreamReader";
import { clearSession, writeSession } from "./session";
import type { StreamRequest } from "@/shared/types/api";
const identity = {
  userId: "user-a",
  identity: "identity-a",
  apiOrigin: "https://shared.example.test",
};
const request: StreamRequest = {
  task: "chat",
  tab_id: 1,
  reading_session_id: "session-a",
  page_url: "https://article.example",
  selected_text: "Selected passage",
  page_content: "",
  user_prompt: "Explain",
  content_type: "html_article",
};
afterEach(async () => {
  await setExtensionEnabled(true);
  await clearSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("blocks AI generation while paused and does not dispatch it after re-enabling", async () => {
  await writeSession(identity);
  await setExtensionEnabled(false);
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(
    api("/quiz/generate", { method: "POST", json: {} }),
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(
    streamAI(request, new AbortController().signal, vi.fn()),
  ).rejects.toMatchObject({ name: "AbortError" });
  await setExtensionEnabled(true);
  expect(fetcher).not.toHaveBeenCalled();
});
it("cancels active SSE through the master switch without replaying it", async () => {
  await writeSession(identity);
  const fetcher = vi.fn().mockImplementation(
    async (_url, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener(
              "abort",
              () => controller.error(new DOMException("Paused", "AbortError")),
              { once: true },
            );
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const promise = expect(
    streamAI(request, new AbortController().signal, vi.fn()),
  ).rejects.toMatchObject({ name: "AbortError" });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  await setExtensionEnabled(false);
  await promise;
  await setExtensionEnabled(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("uses the profile backend for REST and SSE instead of the build-time default", async () => {
  await writeSession(identity);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('{"data":{}}', { status: 200 }))
    .mockResolvedValueOnce(
      new Response(
        'event: done\ndata: {"message_id":"m","finish_reason":"stop"}\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    );
  vi.stubGlobal("fetch", fetcher);
  await api("/users/me");
  await streamAI(request, new AbortController().signal, vi.fn());
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    "https://shared.example.test/api/v1/users/me",
    "https://shared.example.test/api/v1/ai/stream",
  ]);
});
it("releases completed request listeners so later power changes cannot abort them", async () => {
  const request = await activeRequest();
  request.release();
  await setExtensionEnabled(false);
  expect(await readExtensionEnabled()).toBe(false);
  expect(request.signal.aborted).toBe(false);
});
