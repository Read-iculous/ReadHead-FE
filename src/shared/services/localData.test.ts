import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import {
  dataScope,
  localEntries,
  localRead,
  localWrite,
  purgeLocalData,
} from "./localData";
it("isolates profiles and servers, expires drafts and bounds retained entries", async () => {
  const session = {
    identity: crypto.randomUUID(),
    userId: "reader",
    apiOrigin: "http://one.test",
  };
  const scope = dataScope(session);
  await localWrite(scope, "draft", "article", { draft: "work" });
  expect(
    await localRead(
      dataScope({ ...session, apiOrigin: "http://two.test" }),
      "draft",
      "article",
    ),
  ).toBeUndefined();
  expect(
    await localRead(
      dataScope({ ...session, userId: "other" }),
      "draft",
      "article",
    ),
  ).toBeUndefined();
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 31 * 86400000);
  expect(await localRead(scope, "draft", "article")).toBeUndefined();
  vi.restoreAllMocks();
  for (let index = 0; index < 51; index++)
    await localWrite(scope, "draft", String(index), index);
  expect((await localEntries(scope, "draft")).length).toBe(50);
});
it("purges user content and rejects a late write from the disconnected session", async () => {
  const scope = crypto.randomUUID();
  await localWrite(scope, "quiz", "page", { answers: { 1: 0 } });
  await purgeLocalData(scope);
  expect(await localRead(scope, "quiz", "page")).toBeUndefined();
  await expect(
    localWrite(scope, "quiz", "page", { answers: { 1: 1 } }),
  ).rejects.toMatchObject({ name: "AbortError" });
});
it("refuses new outbox entries at capacity without evicting pending work", async () => {
  const scope = crypto.randomUUID();
  for (let index = 0; index < 500; index++)
    await localWrite(scope, "outbox", String(index), { index });
  await expect(localWrite(scope, "outbox", "overflow", {})).rejects.toThrow(
    "500",
  );
  expect((await localEntries(scope, "outbox")).length).toBe(500);
  expect(await localRead(scope, "outbox", "0")).toEqual({ index: 0 });
});
