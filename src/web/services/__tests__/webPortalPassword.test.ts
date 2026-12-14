/**
 * Dual-auth password service (BE-29 completion): `patchPassword` omits
 * `current_password` entirely for a first-time set (OAuth-only account) and
 * includes it for a normal change; the NO_PASSWORD_SET fallback copy stays
 * informative should an older backend ever answer with it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.fn();

vi.mock("@/shared/services/apiClient", async () => {
  const actual = await import("@/shared/services/apiClient");
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

import "@/shared/i18n";
import { setTokens } from "@/web/auth/tokenStore";
import { accountChangeMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { patchPassword } from "@/web/services/webPortalService";

beforeEach(() => {
  setTokens("test-access-token", "test-refresh-token");
  apiMock.mockReset();
  apiMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("patchPassword (dual-auth BE-29)", () => {
  it("normal change sends both current_password and new_password", async () => {
    await patchPassword("OldPass-1!", "NewPass-2!");
    expect(apiMock).toHaveBeenCalledTimes(1);
    const [, opts] = apiMock.mock.calls[0] as [string, { json: Record<string, string> }];
    expect(opts.json).toEqual({
      current_password: "OldPass-1!",
      new_password: "NewPass-2!",
    });
  });

  it("first-time set (null) OMITS current_password entirely", async () => {
    await patchPassword(null, "FirstPass-1!");
    expect(apiMock).toHaveBeenCalledTimes(1);
    const [, opts] = apiMock.mock.calls[0] as [string, { json: Record<string, string> }];
    expect(opts.json).toEqual({ new_password: "FirstPass-1!" });
    expect("current_password" in opts.json).toBe(false);
  });

  it("NO_PASSWORD_SET maps to the informative fallback copy", () => {
    const text = accountChangeMessage(
      toApiErrorView({ status: 400, code: "NO_PASSWORD_SET", detail: "x", field: null }),
    );
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toBe("detail");
  });
});
