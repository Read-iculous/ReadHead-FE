/**
 * idb helper tests (FE-23) — jsdom ships no IndexedDB, so the suite covers
 * the localStorage fallback tier end-to-end: FIFO enqueue order, keyed
 * delete, clear, and corrupt-entry resilience.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createIdbStore } from "@/shared/services/idb";

const FALLBACK_KEY = "readhead_test_outbox";

afterEach(() => {
  localStorage.removeItem(FALLBACK_KEY);
});

describe("createIdbStore — localStorage fallback tier", () => {
  it("detects the missing IndexedDB and routes to the fallback", async () => {
    const store = createIdbStore("test-db", "outbox", FALLBACK_KEY);
    const rows = await store.getAll<{ id: number; label: string }>();
    expect(rows).toEqual([]); // no crash, no corruption
  });

  it("preserves FIFO enqueue order across getAll", async () => {
    const store = createIdbStore("test-db", "outbox", FALLBACK_KEY);
    await store.put({ id: 1, label: "first" });
    await store.put({ id: 2, label: "second" });
    await store.put({ id: 3, label: "third" });
    const rows = await store.getAll<{ id: number; label: string }>();
    expect(rows.map((row) => row.label)).toEqual(["first", "second", "third"]);
  });

  it("deletes by key and keeps the remaining order", async () => {
    const store = createIdbStore("test-db", "outbox", FALLBACK_KEY);
    await store.put({ id: 1, label: "a" });
    await store.put({ id: 2, label: "b" });
    await store.delete(1);
    const rows = await store.getAll<{ id: number; label: string }>();
    expect(rows).toEqual([{ id: 2, label: "b" }]);
  });

  it("clear wipes both the fallback mirror and any db rows", async () => {
    const store = createIdbStore("test-db", "outbox", FALLBACK_KEY);
    await store.put({ id: 1, label: "a" });
    await store.clear();
    expect(await store.getAll()).toEqual([]);
    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
  });

  it("treats a corrupted fallback entry as an empty store", async () => {
    localStorage.setItem(FALLBACK_KEY, "{not json");
    const store = createIdbStore("test-db", "outbox", FALLBACK_KEY);
    expect(await store.getAll()).toEqual([]);
  });
});
