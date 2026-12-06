import { openDB, type DBSchema } from "idb";
import type { LocalSession } from "./session";
import { API_ORIGIN } from "./config";
interface Entry {
  id: string;
  scope: string;
  kind: string;
  key: string;
  updated: number;
  value: unknown;
}
interface LocalDB extends DBSchema {
  entries: { key: string; value: Entry; indexes: { scope: string } };
}
const disabled = () =>
  typeof chrome !== "undefined" &&
  Boolean(chrome.extension?.inIncognitoContext);
const TTL = 30 * 86400000;
const database = () =>
  openDB<LocalDB>("readhead-local-v1", 1, {
    upgrade(db) {
      db.createObjectStore("entries", { keyPath: "id" }).createIndex(
        "scope",
        "scope",
      );
    },
  });
export const dataScope = (session: LocalSession) =>
  `${session.apiOrigin || API_ORIGIN}|${session.userId}|${session.identity}`;
export async function localRead<T>(
  scope: string,
  kind: string,
  key: string,
): Promise<T | undefined> {
  if (typeof indexedDB === "undefined" || disabled()) return;
  const db = await database();
  const id = `${scope}|${kind}|${key}`;
  const item = await db.get("entries", id);
  if (!item) return;
  if (Date.now() - item.updated > TTL && kind !== "outbox") {
    await db.delete("entries", id);
    return;
  }
  return item.value as T;
}
export async function localWrite(
  scope: string,
  kind: string,
  key: string,
  value: unknown,
): Promise<void> {
  if (typeof indexedDB === "undefined" || disabled()) return;
  const db = await database();
  const tx = db.transaction("entries", "readwrite");
  if (await tx.store.get(`${scope}|revoked`)) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new DOMException("Session changed", "AbortError");
  }
  const entries = (await tx.store.index("scope").getAll(scope)).filter(
    (e) => e.kind === kind,
  );
  const id = `${scope}|${kind}|${key}`;
  if (
    kind === "outbox" &&
    entries.length >= 500 &&
    !entries.some((e) => e.id === id)
  ) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new Error(
      "Hàng đợi đã đủ 500 thay đổi. Đồng bộ trước khi chỉnh sửa tiếp.",
    );
  }
  if (kind !== "outbox") {
    const keep = entries
      .filter((e) => e.id !== id && Date.now() - e.updated <= TTL)
      .sort((a, b) => b.updated - a.updated)
      .slice(0, 49);
    for (const entry of entries)
      if (entry.id !== id && !keep.includes(entry))
        await tx.store.delete(entry.id);
  }
  await tx.store.put({
    id,
    scope,
    kind,
    key,
    value,
    updated:
      kind === "outbox"
        ? entries.find((e) => e.id === id)?.updated || Date.now()
        : Date.now(),
  });
  await tx.done;
}
export async function localEntries<T>(
  scope: string,
  kind: string,
): Promise<Array<{ key: string; value: T }>> {
  if (typeof indexedDB === "undefined" || disabled()) return [];
  const db = await database();
  return (await db.getAllFromIndex("entries", "scope", scope))
    .filter((e) => e.kind === kind)
    .sort((a, b) => a.updated - b.updated)
    .map((e) => ({ key: e.key, value: e.value as T }));
}
export async function localRemove(scope: string, kind: string, key: string) {
  const db = await database();
  await db.delete("entries", `${scope}|${kind}|${key}`);
}
export async function purgeLocalData(scope: string) {
  if (typeof indexedDB === "undefined" || disabled()) return;
  const db = await database();
  const tx = db.transaction("entries", "readwrite");
  for (const id of await tx.store.index("scope").getAllKeys(scope))
    await tx.store.delete(id);
  await tx.store.put({
    id: `${scope}|revoked`,
    scope,
    kind: "revoked",
    key: "",
    updated: Date.now(),
    value: true,
  });
  await tx.done;
}
