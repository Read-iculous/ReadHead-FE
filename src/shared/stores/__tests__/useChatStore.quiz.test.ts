/**
 * FE-36 — useChatStore.addQuizTurn: the CLIENT-SIDE quiz card turn
 * (BE has no append-message API) — idempotent per quiz id.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useChatStore } from "@/shared/stores/useChatStore";
import { setStorageAdapter, type KvStorage } from "@/shared/services/storageAdapter";

function mapAdapter(): KvStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async remove(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

beforeEach(() => {
  setStorageAdapter(mapAdapter());
  useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
});

describe("addQuizTurn", () => {
  it("appends an assistant turn carrying the quiz ref", () => {
    const turn = useChatStore.getState().addQuizTurn("sess-1", {
      quizId: "qz-1",
      questionCount: 4,
      source: "page",
    });

    expect(turn.id).toBe("quiz-qz-1");
    expect(turn.role).toBe("assistant");
    expect(turn.quiz).toEqual({ quizId: "qz-1", questionCount: 4, source: "page" });
    expect(useChatStore.getState().conversations["sess-1"]?.turns).toHaveLength(1);
  });

  it("is IDEMPOTENT per quiz id — re-triggers never duplicate the card", () => {
    const store = useChatStore.getState();
    store.addQuizTurn("sess-1", { quizId: "qz-1", questionCount: 4, source: "page" });
    store.addQuizTurn("sess-1", { quizId: "qz-1", questionCount: 4, source: "page" });
    store.addQuizTurn("sess-1", { quizId: "qz-2", questionCount: 3, source: "auto" });

    const turns = useChatStore.getState().conversations["sess-1"]?.turns ?? [];
    expect(turns.map((turn) => turn.id)).toEqual(["quiz-qz-1", "quiz-qz-2"]);
    expect(turns[1].quiz?.source).toBe("auto");
  });
});
