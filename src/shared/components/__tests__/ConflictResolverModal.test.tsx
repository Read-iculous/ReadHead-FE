/**
 * ConflictResolverModal tests (FE-18) — focus trap + Esc defers without
 * choosing (resolution stays pending), tombstone-aware actions, keep-local
 * / accept-cloud, and the settings per-field diff. syncClient resolution
 * functions are mocked; the conflict state comes from the real status store.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/syncClient", () => ({
  resolveKeepLocal: vi.fn(async () => undefined),
  resolveAcceptCloud: vi.fn(async () => undefined),
  resolveDiscardLocal: vi.fn(async () => undefined),
  resolveRecreateOnServer: vi.fn(async () => undefined),
  resolveSettingsMerge: vi.fn(async () => undefined),
}));

import { ConflictResolverModal } from "@/shared/components/ConflictResolverModal";
import { useSyncStatusStore, type SyncStatusState } from "@/shared/stores/useSyncStatusStore";
import {
  resolveAcceptCloud,
  resolveDiscardLocal,
  resolveKeepLocal,
  resolveRecreateOnServer,
  resolveSettingsMerge,
} from "@/shared/services/syncClient";
import type { OutboxItem, SyncRecord } from "@/shared/types/sync";

function outboxItem(partial: Partial<OutboxItem>): OutboxItem {
  return { id: 1, queued_at: 1, entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: {}, ...partial };
}

function serverRecord(payload: Record<string, unknown>, isDeleted = false): SyncRecord {
  return { id: "h1", version: 5, is_deleted: isDeleted, updated_at: "2026-12-08T00:00:00Z", payload };
}

type Conflict = NonNullable<SyncStatusState["conflict"]>;

function seedConflict(conflict: Conflict): void {
  useSyncStatusStore.setState({ conflict, conflictPending: true });
}

/** The modal hooks use the project's data-rh-* convention, not data-testid. */
const q = (hook: string): Element => {
  const el = document.querySelector(`[data-rh-${hook}]`);
  if (!el) throw new Error(`missing [data-rh-${hook}]`);
  return el;
};

beforeEach(() => {
  useSyncStatusStore.getState().reset();
});
afterEach(() => {
  cleanup(); // vitest runs without globals → RTL auto-cleanup is off
  useSyncStatusStore.getState().reset();
  vi.clearAllMocks();
});

describe("version-conflict mode", () => {
  it("renders a side-by-side diff and resolves Keep Local / Accept Cloud", async () => {
    seedConflict({
      item: outboxItem({ payload: { user_note: "bản của tôi" } }),
      serverRecord: serverRecord({ user_note: "bản đám mây" }),
      clientVersion: 1,
      deletedElsewhere: false,
    });
    render(<ConflictResolverModal />);
    expect(q("conflict-diff")).toBeTruthy();
    expect(screen.getByText("Bản của tôi")).toBeTruthy();
    // Payload previews render as JSON — assert by substring.
    expect(screen.getByText((content) => content.includes("bản của tôi"))).toBeTruthy();
    // "Nhận bản đám mây" button also contains the phrase — match the <pre> only.
    expect(screen.getByText((content, el) => el?.tagName === "PRE" && content.includes("bản đám mây"))).toBeTruthy();

    fireEvent.click(q("conflict-keep-local"));
    expect(resolveKeepLocal).toHaveBeenCalledTimes(1);

    fireEvent.click(q("conflict-accept-cloud"));
    expect(resolveAcceptCloud).toHaveBeenCalledTimes(1);
  });

  it("focus enters the dialog on open and Tab cycles INSIDE it (focus trap)", () => {
    seedConflict({
      item: outboxItem({}),
      serverRecord: serverRecord({}),
      clientVersion: 1,
      deletedElsewhere: false,
    });
    render(<ConflictResolverModal />);
    const first = q("conflict-keep-local");
    const last = q("conflict-accept-cloud") as HTMLElement;
    expect(document.activeElement).toBe(first); // autofocus
    // Tab from the last control wraps to the first.
    last.focus();
    fireEvent.keyDown(q("conflict-dialog"), { key: "Tab" });
    expect(document.activeElement).toBe(first);
    // Shift+Tab from the first wraps back to the last.
    fireEvent.keyDown(q("conflict-dialog"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("Esc defers without choosing — a pending chip re-opens the dialog", () => {
    seedConflict({
      item: outboxItem({}),
      serverRecord: serverRecord({}),
      clientVersion: 1,
      deletedElsewhere: false,
    });
    render(<ConflictResolverModal />);
    fireEvent.keyDown(q("conflict-dialog"), { key: "Escape" });
    // Dialog closed, resolution still pending, nothing silently overwritten.
    expect(document.querySelector("[data-rh-conflict-dialog]")).toBeNull();
    expect(useSyncStatusStore.getState().conflictPending).toBe(true);
    expect(resolveKeepLocal).not.toHaveBeenCalled();
    // The chip re-opens the dialog for resolution.
    fireEvent.click(q("conflict-chip"));
    expect(document.querySelector("[data-rh-conflict-dialog]")).toBeTruthy();
  });
});

describe("tombstone mode (deleted elsewhere)", () => {
  it("defaults to Discard (never resurrect) and offers Recreate on server", () => {
    seedConflict({
      item: outboxItem({ payload: { user_note: "ghi chú offline" } }),
      serverRecord: serverRecord({}, true),
      clientVersion: 1,
      deletedElsewhere: true,
    });
    render(<ConflictResolverModal />);
    const discard = q("conflict-discard");
    expect(document.activeElement).toBe(discard); // recommended default focus
    fireEvent.click(discard);
    expect(resolveDiscardLocal).toHaveBeenCalledTimes(1);

    fireEvent.click(q("conflict-recreate"));
    expect(resolveRecreateOnServer).toHaveBeenCalledTimes(1);
    expect(resolveKeepLocal).not.toHaveBeenCalled();
  });
});

describe("settings per-field diff", () => {
  it("diffs field by field and pushes the merged resolution", () => {
    seedConflict({
      item: outboxItem({ entity_type: "settings", entity_id: "s", payload: { target_language: "en", persona: "student" } }),
      serverRecord: serverRecord({ target_language: "ja", persona: "general", version: 8 }),
      clientVersion: 7,
      deletedElsewhere: false,
    });
    render(<ConflictResolverModal />);
    // Both fields listed with keep-mine / keep-theirs choices.
    expect(screen.getByText("Ngôn ngữ dịch")).toBeTruthy();
    expect(screen.getByText("Chân dung hỗ trợ")).toBeTruthy();
    fireEvent.click(q("conflict-push-merged"));
    // Merged payload = per-field choices (keep-mine default) + server version.
    expect(resolveSettingsMerge).toHaveBeenCalledWith(
      expect.objectContaining({ target_language: "en", persona: "student" }),
    );
  });
});
