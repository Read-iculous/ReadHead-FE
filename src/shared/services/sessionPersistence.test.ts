import { afterEach, expect, it, vi } from "vitest";
import {
  readSession,
  restoreSession,
  writeSession,
  clearSession,
  SESSION_KEY,
} from "./session";
afterEach(() => vi.unstubAllGlobals());
function storage() {
  const local: Record<string, unknown> = {};
  const session: Record<string, unknown> = {};
  const area = (values: Record<string, unknown>) => ({
    get: vi.fn(async (key: string | null) =>
      key ? { [key]: values[key] } : { ...values },
    ),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(values, items);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of typeof keys === "string" ? [keys] : keys)
        delete values[key];
    }),
    setAccessLevel: vi.fn(async () => undefined),
  });
  vi.stubGlobal("chrome", {
    runtime: { id: "test-extension" },
    storage: { local: area(local), session: area(session) },
  });
  return { local, session };
}
const profile = {
  userId: "user-a",
  identity: "identity-a",
  apiOrigin: "https://shared.example.test",
};
it("keeps the profile and backend after browser-session storage is cleared", async () => {
  const data = storage();
  await writeSession(profile);
  for (const key of Object.keys(data.session)) delete data.session[key];
  expect(await readSession()).toEqual(profile);
  expect(data.local[SESSION_KEY]).toEqual(profile);
});
it("migrates existing session-only identities without creating a new profile", async () => {
  const data = storage();
  data.session[SESSION_KEY] = profile;
  expect(await restoreSession()).toEqual(profile);
  expect(data.local[SESSION_KEY]).toEqual(profile);
  expect(data.session[SESSION_KEY]).toBeUndefined();
});
it("clears identity and transient reading data while preserving the device power switch", async () => {
  const data = storage();
  await writeSession(profile);
  data.local.readhead_extension_enabled = false;
  data.session.rh_context_1 = { url: "https://article.example" };
  await clearSession("identity-a");
  expect(await readSession()).toBeNull();
  expect(data.session.rh_context_1).toBeUndefined();
  expect(data.local.readhead_extension_enabled).toBe(false);
});
