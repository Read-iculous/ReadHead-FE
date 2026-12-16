/**
 * Activation gate (FE-41 master switch × FE-16 domain gate) — bug L2:
 * a frame that starts blocked and boots later must still obey the master
 * switch (stored value AND live toggles).
 */
import { describe, expect, it, vi } from "vitest";
import { ActivationGate } from "@/extension/content/activationGate";

function harness(initial: { master: boolean; blocked: boolean }) {
  let master = initial.master;
  let blocked = initial.blocked;
  let masterListener: ((enabled: boolean) => void) | null = null;
  let blockedListener: (() => void) | null = null;
  const boot = vi.fn();
  const apply = vi.fn();
  const gate = new ActivationGate({
    readMaster: async () => master,
    subscribeMaster: (listener) => {
      masterListener = listener;
    },
    readBlocked: async () => blocked,
    subscribeBlocked: (listener) => {
      blockedListener = listener;
    },
    boot,
    apply,
  });
  return {
    gate,
    boot,
    apply,
    toggleMaster(enabled: boolean) {
      master = enabled;
      masterListener?.(enabled);
    },
    async setBlocked(value: boolean) {
      blocked = value;
      blockedListener?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe("ActivationGate", () => {
  it("boots immediately when the switch is ON and the domain is allowed", async () => {
    const h = harness({ master: true, blocked: false });
    await h.gate.start();
    expect(h.boot).toHaveBeenCalledTimes(1);
    expect(h.gate.active).toBe(true);
  });

  it("stays inert (zero DOM) when the stored switch is OFF", async () => {
    const h = harness({ master: false, blocked: false });
    await h.gate.start();
    expect(h.boot).not.toHaveBeenCalled();
    expect(h.gate.active).toBe(false);
  });

  it("boots on ON without a reload, then tears down on OFF", async () => {
    const h = harness({ master: false, blocked: false });
    await h.gate.start();
    h.toggleMaster(true);
    expect(h.boot).toHaveBeenCalledTimes(1);
    h.toggleMaster(false);
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.gate.active).toBe(false);
  });

  it("L2: a frame booted after unblock still obeys the master switch", async () => {
    // Settings cache missing at load → fail-closed → blocked.
    const h = harness({ master: true, blocked: true });
    await h.gate.start();
    expect(h.boot).not.toHaveBeenCalled();

    await h.setBlocked(false); // first settings sync after sign-in
    expect(h.boot).toHaveBeenCalledTimes(1);

    h.toggleMaster(false); // popup switch OFF must reach THIS tab
    expect(h.gate.active).toBe(false);
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("L2: a stored OFF switch is honored when the domain unblocks later", async () => {
    const h = harness({ master: false, blocked: true });
    await h.gate.start();
    await h.setBlocked(false);
    expect(h.boot).not.toHaveBeenCalled();
    expect(h.gate.active).toBe(false);

    h.toggleMaster(true);
    expect(h.boot).toHaveBeenCalledTimes(1);
  });

  it("re-blocking a booted frame tears it down; unblocking re-attaches", async () => {
    const h = harness({ master: true, blocked: false });
    await h.gate.start();
    await h.setBlocked(true);
    expect(h.gate.active).toBe(false);
    await h.setBlocked(false);
    expect(h.gate.active).toBe(true);
    expect(h.boot).toHaveBeenCalledTimes(1);
    expect(h.apply).toHaveBeenCalledTimes(2);
  });

  it("ignores settings changes that do not flip the blocked state", async () => {
    const h = harness({ master: true, blocked: false });
    await h.gate.start();
    await h.setBlocked(false);
    expect(h.apply).not.toHaveBeenCalled();
  });
});
