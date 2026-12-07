import { restoreDraft, saveDraft } from "@/shared/services/draftRecovery";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/shared/services/apiClient";
import { activeTabContext, extractPage } from "@/shared/services/extension";
import { isExtension } from "@/shared/services/config";
import { streamAI } from "@/shared/services/sseStreamReader";
import { utf8Size } from "@/shared/services/utf8";
import {
  domainBlocked,
  hasSensitiveText,
} from "@/shared/services/readingPolicy";
import { useWorkspaceStore, type Turn } from "@/shared/stores/workspaceStore";
import { useAuthStore } from "@/shared/stores/authStore";
import type {
  Envelope,
  SensitiveResult,
  Settings,
  StreamRequest,
} from "@/shared/types/api";
import type { PendingAction, TabContext } from "@/shared/types/messages";
import type {
  Conversation,
  Message,
  PageData,
} from "@/shared/types/api/library";

export function useReadingWorkspace(settings: Settings | undefined) {
  const session = useAuthStore((state) => state.session);
  const [context, setContext] = useState<TabContext | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [recovery, setRecovery] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyKeys, setBusyKeys] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<{
    request: StreamRequest;
    key: string;
    preview: string;
  } | null>(null);
  const streams = useRef(new Map<string, AbortController>());
  const scanControllers = useRef(new Set<AbortController>());
  const generation = useRef(0);
  const recoveredKeys = useRef(new Set<string>());
  const draftTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const contextRef = useRef<TabContext | null>(null);
  const { ensure, update, reset } = useWorkspaceStore();
  const key = context
    ? `${context.tabId}:${context.readingSessionId}:${settings?.privacy_mode_enabled ? "private" : "normal"}`
    : null;
  const space = useWorkspaceStore((state) =>
    key && state.owner === session?.identity ? state.spaces[key] : undefined,
  );

  useEffect(() => {
    const activeStreams = streams.current;
    const scans = scanControllers.current;
    if (useWorkspaceStore.getState().owner !== (session?.identity || null))
      reset(session?.identity || null);
    return () => {
      for (const controller of activeStreams.values()) controller.abort();
      for (const controller of scans) controller.abort();
    };
  }, [session?.identity, reset]);
  useEffect(() => {
    if (!key || !context || !settings) return;
    ensure(key, context);
    setRecovery("");
    if (
      !recoveredKeys.current.has(key) &&
      session &&
      !settings.privacy_mode_enabled
    ) {
      let active = true;
      const before = useWorkspaceStore.getState().spaces[key];
      if (
        before.draft ||
        before.turns.length ||
        before.selection ||
        before.page
      ) {
        recoveredKeys.current.add(key);
        return;
      }
      void restoreDraft(session, context.url)
        .then((saved) => {
          if (
            !active ||
            useWorkspaceStore.getState().owner !== session.identity
          )
            return;
          recoveredKeys.current.add(key);
          if (!saved) return;
          // Never overwrite typing or an action received during asynchronous hydration.
          if (useWorkspaceStore.getState().spaces[key] !== before) return;
          update(key, (current) => ({
            ...current,
            ...saved,
            conversationId: undefined,
          }));
          if (saved.draft || saved.turns.length)
            setRecovery(
              "Đã khôi phục bản nháp trên máy. Gửi khi bạn sẵn sàng; cuộc trò chuyện cũ không tự kết nối lại.",
            );
        })
        .catch(() => setRecovery("Không đọc được bản nháp trên máy."));
      return () => {
        active = false;
      };
    }
  }, [key, context, ensure, session, settings, update]);

  useEffect(() => {
    if (!session || !settings || settings.privacy_mode_enabled) return;
    const timers = draftTimers.current;
    const persist = (source: string, value: NonNullable<typeof space>) => {
      if (source.endsWith(":private")) return;
      clearTimeout(timers.get(source));
      timers.set(
        source,
        setTimeout(() => {
          void saveDraft(session, value).catch(() =>
            setRecovery(
              "Không lưu được bản nháp. Hãy sao chép nội dung trước khi đóng panel.",
            ),
          );
        }, 300),
      );
    };
    const unsubscribe = useWorkspaceStore.subscribe((state, previous) => {
      if (state.owner !== session.identity) return;
      for (const [source, value] of Object.entries(state.spaces))
        if (value !== previous.spaces[source]) persist(source, value);
    });
    return () => {
      unsubscribe();
    };
  }, [session, settings]);

  const refreshContext = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError(null);
    setBlocked(null);
    try {
      const next = await activeTabContext();
      if (request !== generation.current) return;
      contextRef.current = next;
      setContext(next);
    } catch (failure) {
      if (request === generation.current) {
        setContext(null);
        contextRef.current = null;
        setError(failure);
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refreshContext();
    // Content scripts (bubble mode) have no chrome.tabs: the page IS the
    // tab, so there is nothing to re-resolve on activation/update events.
    if (!isExtension() || typeof chrome.tabs?.onActivated === "undefined")
      return;
    const activated = (info: chrome.tabs.OnActivatedInfo) => {
      if (!contextRef.current || info.windowId === contextRef.current.windowId)
        void refreshContext();
    };
    const changed = (tabId: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (
        info.url &&
        (!contextRef.current || contextRef.current.tabId === tabId)
      )
        void refreshContext();
    };
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(changed);
    return () => {
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(changed);
    };
  }, [refreshContext]);

  const readPage = useCallback(async () => {
    if (!context || !key) return;
    if (
      !settings ||
      domainBlocked(context.url, settings.blacklisted_domains || []) ||
      Boolean(
        context.topUrl &&
          domainBlocked(context.topUrl, settings.blacklisted_domains || []),
      )
    ) {
      setError(
        new Error(
          "Trang này nằm trong danh sách chặn hoặc chưa tải được thiết lập riêng tư.",
        ),
      );
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const page = await extractPage(context);
      if (useWorkspaceStore.getState().owner !== session?.identity) return;
      update(key, (current) => ({
        ...current,
        page,
        selection: page.selection,
      }));
    } catch (failure) {
      setError(failure);
    } finally {
      setLoading(false);
    }
  }, [context, key, update, settings, session?.identity]);

  useEffect(() => {
    if (!isExtension() || !context || !key) return;
    let active = true;
    async function receive() {
      const storageKey = `rh_action_${context!.tabId}`;
      const action = (await chrome.storage.session.get(storageKey))[
        storageKey
      ] as PendingAction | undefined;
      if (!active || !action || action.pageUrl !== context!.url) return;
      update(key!, (current) => ({
        ...current,
        selection: action.text,
        task: action.task,
        intent: action.intent,
      }));
      await chrome.storage.session.remove(storageKey);
    }
    void receive();
    const listener = (message: unknown) => {
      if (
        message &&
        typeof message === "object" &&
        "type" in message &&
        message.type === "ACTION_READY"
      )
        void refreshContext();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      active = false;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [context, key, update, refreshContext]);

  useEffect(() => {
    if (!isExtension() || typeof chrome.tabs?.onRemoved === "undefined") return;
    const closed = (tabId: number) => {
      for (const [streamKey, controller] of streams.current)
        if (streamKey.startsWith(`${tabId}:`)) controller.abort();
      if (contextRef.current?.tabId === tabId) void refreshContext();
    };
    chrome.tabs.onRemoved.addListener(closed);
    return () => chrome.tabs.onRemoved.removeListener(closed);
  }, [refreshContext]);

  async function execute(request: StreamRequest, sourceKey: string) {
    if (streams.current.has(sourceKey) || streams.current.size >= 2) {
      setError(
        new Error(
          "Tối đa hai luồng cùng lúc; hãy đợi hoặc dừng phản hồi trước.",
        ),
      );
      return;
    }
    const controller = new AbortController();
    streams.current.set(sourceKey, controller);
    setBusyKeys([...streams.current.keys()]);
    const turnId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    const prompt =
      request.user_prompt ||
      {
        explain: "Giải thích đoạn này",
        summarize: "Tóm tắt nội dung",
        translate: "Dịch đoạn này",
        simplify: "Diễn giải dễ hiểu",
        chat: "Hỏi về bài đọc",
      }[request.task];
    const turns: Turn[] = [
      { id: turnId, role: "user", text: prompt, status: "done", citations: [] },
      {
        id: assistantId,
        role: "assistant",
        text: "",
        status: "streaming",
        citations: [],
      },
    ];
    update(sourceKey, (current) => ({
      ...current,
      draft: current.draft === request.user_prompt ? "" : current.draft,
      turns: [...current.turns, ...turns],
    }));
    const editTurn = (apply: (turn: Turn) => Turn) =>
      update(sourceKey, (current) => ({
        ...current,
        turns: current.turns.map((turn) =>
          turn.id === assistantId ? apply(turn) : turn,
        ),
      }));
    try {
      await streamAI(request, controller.signal, (event) => {
        if (useWorkspaceStore.getState().owner !== session?.identity) return;
        if (event.type === "start")
          update(sourceKey, (current) => ({
            ...current,
            conversationId: event.data.conversation_id,
          }));
        if (event.type === "token")
          editTurn((turn) => ({
            ...turn,
            text: turn.text + event.data.content,
          }));
        if (event.type === "citation")
          editTurn((turn) => ({
            ...turn,
            citations: [...turn.citations, event.data],
          }));
        if (event.type === "done")
          editTurn((turn) => ({
            ...turn,
            status: "done",
            meta: event.data,
            persistedMessageId: request.ephemeral_history
              ? undefined
              : event.data.message_id,
          }));
        if (event.type === "error")
          editTurn((turn) => ({
            ...turn,
            status: "error",
            error: event.data.detail,
          }));
      });
    } catch (failure) {
      if (useWorkspaceStore.getState().owner !== session?.identity) return;
      const interrupted =
        failure instanceof DOMException && failure.name === "AbortError";
      editTurn((turn) => ({
        ...turn,
        status: interrupted ? "interrupted" : "error",
        error: interrupted
          ? "Đã dừng phản hồi."
          : failure instanceof Error
            ? failure.message
            : "Không nhận được phản hồi.",
      }));
      update(sourceKey, (current) => ({
        ...current,
        draft: current.draft || request.user_prompt,
      }));
    } finally {
      streams.current.delete(sourceKey);
      setBusyKeys([...streams.current.keys()]);
    }
  }

  async function send() {
    if (!space || !key || !context || !settings || streams.current.has(key))
      return;
    setError(null);
    setBlocked(null);
    if (
      domainBlocked(context.url, settings.blacklisted_domains || []) ||
      Boolean(
        context.topUrl &&
          domainBlocked(context.topUrl, settings.blacklisted_domains || []),
      )
    ) {
      setError(
        new Error(
          "Trang này nằm trong danh sách chặn. Bạn có thể điều chỉnh trong cài đặt riêng tư.",
        ),
      );
      return;
    }
    const sourceKey = key;
    const selected = space.selection;
    const page = selected ? "" : space.page?.text || "";
    const request: StreamRequest = {
      task: space.task,
      page_url: context.url,
      page_title: context.title,
      reading_session_id: context.readingSessionId,
      tab_id: context.tabId,
      selected_text: selected,
      page_content: page,
      user_prompt: space.draft,
      content_type: "html_article",
    };
    if (!selected && !page) {
      setError(
        new Error(
          "Hãy đọc nội dung trang hoặc chọn một đoạn văn trước khi gửi.",
        ),
      );
      return;
    }
    if (utf8Size(request.user_prompt) > 2000) {
      setError(
        new Error("Câu hỏi vượt giới hạn 2.000 byte. Hãy rút gọn một chút."),
      );
      return;
    }
    if (settings.privacy_mode_enabled) {
      const history = space.turns
        .filter((turn) => turn.status === "done" && turn.text)
        .slice(-10)
        .map((turn) => ({ role: turn.role, content: turn.text }));
      while (utf8Size(JSON.stringify(history)) > 15000) history.shift();
      request.ephemeral_history = history;
    } else if (space.conversationId)
      request.conversation_id = space.conversationId;
    const controller = new AbortController();
    scanControllers.current.add(controller);
    setLoading(true);
    try {
      const text = [
        page,
        selected,
        request.user_prompt,
        ...(request.ephemeral_history?.map((turn) => turn.content) || []),
      ].join("\n");
      if (settings.data_protection_mode && hasSensitiveText(text)) {
        setBlocked({
          key: sourceKey,
          request,
          preview:
            "[Đã ẩn nội dung] Phát hiện chuỗi có thể là thông tin xác thực hoặc số thẻ. Hãy kiểm tra kỹ trước khi gửi.",
        });
        return;
      }
      const result = await api<Envelope<SensitiveResult>>(
        "/ai/check-sensitive",
        { method: "POST", json: { text }, signal: controller.signal },
      );
      if (
        generation.current &&
        contextRef.current?.readingSessionId !== context.readingSessionId
      )
        throw new Error(
          "Tab đã thay đổi. Hãy kiểm tra lại nguồn trước khi gửi.",
        );
      if (result.data.blocked_by_policy) {
        setBlocked({
          key: sourceKey,
          request,
          preview: result.data.redacted_preview,
        });
        return;
      }
      setLoading(false);
      await execute(request, sourceKey);
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === "AbortError"))
        setError(
          failure instanceof ApiError
            ? failure
            : new Error(
                failure instanceof Error
                  ? failure.message
                  : "Không kiểm tra được quyền riêng tư. Chưa gửi yêu cầu.",
              ),
        );
    } finally {
      scanControllers.current.delete(controller);
      setLoading(false);
    }
  }
  return {
    recovery,
    context,
    key,
    space,
    loading,
    error,
    setError,
    readPage,
    refreshContext,
    send,
    resumeConversation: async (conversation: Conversation) => {
      if (
        !key ||
        !context ||
        settings?.privacy_mode_enabled ||
        streams.current.has(key)
      )
        throw new Error(
          "Hãy dừng phản hồi và tắt chế độ riêng tư trước khi tiếp tục.",
        );
      if (conversation.page_url !== context.url)
        throw new Error("Hãy mở đúng bài viết của cuộc trò chuyện này.");
      const sourceKey = key;
      const owner = session?.identity;
      const result = await api<Envelope<PageData<Message>>>(
        `/conversations/${conversation.id}/messages?page_size=100&order=desc`,
      );
      if (
        contextRef.current?.readingSessionId !== context.readingSessionId ||
        useWorkspaceStore.getState().owner !== owner
      )
        throw new Error("Tab đã thay đổi. Hãy mở lại cuộc trò chuyện.");
      await api(`/ai/conversations/${conversation.id}/bind`, {
        method: "POST",
        json: {
          reading_session_id: context.readingSessionId,
          page_url: context.url,
        },
      });
      if (
        contextRef.current?.readingSessionId !== context.readingSessionId ||
        useWorkspaceStore.getState().owner !== owner
      )
        throw new Error("Tab đã thay đổi. Chưa mở cuộc trò chuyện ở tab mới.");
      update(sourceKey, (current) => ({
        ...current,
        conversationId: conversation.id,
        turns: result.data.items
          .slice()
          .reverse()
          .filter(
            (message) =>
              message.sender_role === "user" ||
              message.sender_role === "assistant",
          )
          .map((message) => ({
            id: message.id,
            role: message.sender_role as "user" | "assistant",
            text: message.content,
            status: "done",
            citations: [],
            persistedMessageId:
              message.sender_role === "assistant" ? message.id : undefined,
          })),
      }));
    },
    busy: key ? busyKeys.includes(key) : false,
    backgroundStreams: busyKeys.filter((item) => item !== key).length,
    stop: () => {
      if (key) streams.current.get(key)?.abort();
    },
    blocked,
    cancelBlocked: () => setBlocked(null),
    overrideBlocked: async () => {
      const pending = blocked;
      setBlocked(null);
      if (pending && pending.key === key)
        await execute(
          { ...pending.request, bypass_protection: true },
          pending.key,
        );
    },
    edit: (
      values: Partial<
        Pick<
          NonNullable<typeof space>,
          "selection" | "draft" | "task" | "intent"
        >
      >,
    ) => {
      if (key) update(key, (current) => ({ ...current, ...values }));
    },
    newConversation: () => {
      if (key && !streams.current.has(key))
        update(key, (current) => ({
          ...current,
          turns: [],
          conversationId: undefined,
        }));
    },
  };
}
