import { dataScope, localRead, localWrite } from "./localData";
import { readSession, type LocalSession } from "./session";
import type { ReadingSpace, Turn } from "@/shared/stores/workspaceStore";
interface SavedDraft {
  draft: string;
  task: ReadingSpace["task"];
  turns: Turn[];
}
export async function draftKey(url: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(url),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function restoreDraft(session: LocalSession, url: string) {
  return localRead<SavedDraft>(
    dataScope(session),
    "draft",
    await draftKey(url),
  );
}
export async function saveDraft(session: LocalSession, space: ReadingSpace) {
  const key = await draftKey(space.context.url);
  const write = async () => {
    if ((await readSession())?.identity !== session.identity) return;
    const value: SavedDraft = {
      draft: space.draft.slice(0, 20000),
      task: space.task,
      turns: space.turns.slice(-20).map((turn) => ({
        ...turn,
        text: turn.text.slice(0, 20000),
        status: turn.status === "streaming" ? "interrupted" : turn.status,
      })),
    };
    while (
      new TextEncoder().encode(JSON.stringify(value)).byteLength > 200000 &&
      value.turns.length > 1
    )
      value.turns.shift();
    await localWrite(dataScope(session), "draft", key, value);
  };
  if (navigator.locks)
    await navigator.locks.request("readhead-identity", write);
  else await write();
}
