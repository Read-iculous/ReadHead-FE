/**
 * FE-25 Onboarding Wizard component tests (Spec v2 re-implement).
 *
 * Covers the matrix ACs: name/server validation, profile_id REUSE across
 * network retries vs a FRESH id after 409 PROFILE_ID_CONFLICT, values kept
 * on failure, the offline block, the restore-by-Recovery-ID path (invalid
 * UUID rejected, 404 rolls the identity back), the recovery step's
 * save-confirmation gate, resume-from-persisted-state, and Done being the
 * ONLY writer of `onboarding_completed`.
 *
 * `api` is mocked (no BE); the identity store runs on the jsdom
 * localStorage adapter — both are reset per test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { OnboardingWizard, nextStep } from "@/extension/sidepanel/components/onboarding/OnboardingWizard";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import { useNetworkStore } from "@/shared/stores/useNetworkStore";
import { readOnboardingState, saveOnboardingState } from "@/shared/services/onboardingState";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { installChromeMock, uninstallChromeMock } from "@/tests/chromeMock";
import type { User } from "@/shared/types/auth";

vi.mock("@/shared/services/apiClient", () => ({
  api: vi.fn(),
  ApiError: class extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    constructor(status: number, body: { code?: string; detail: string; field?: string }) {
      super(body.detail);
      this.name = "ApiError";
      this.status = status;
      this.code = body.code ?? "UNKNOWN";
      this.field = body.field ?? null;
    }
  },
}));

import { api, ApiError } from "@/shared/services/apiClient";
const apiMock = vi.mocked(api);

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "11111111-2222-4333-8444-555555555555",
    email: "profile-fakes@readhead.invalid",
    full_name: "Minh Đọc Sách",
    has_password: true,
    avatar_url: null,
    role: "user",
    status: "active",
    is_verified: false,
    created_at: "2026-12-08T00:00:00Z",
    linked_accounts: [],
    ...overrides,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

beforeEach(async () => {
  localStorage.clear();
  apiMock.mockReset();
  useAuthStore.setState({
    identity: null,
    user: null,
    isAuthenticated: false,
    isLoading: false,
  });
  useNetworkStore.setState({ online: true });
  // The FE-37 wizard STARTS at the auth (Web Portal handoff) step; the
  // profile-focused suites below seed the persisted state to "profile" so
  // they exercise exactly what FE-25 covered, unchanged.
  await saveOnboardingState({ step: "profile" });
});

afterEach(() => {
  // Unmount BEFORE removing the chrome stub: onMounted listeners (e.g. the
  // FE-37 AuthStep broadcast subscription) touch chrome.runtime in cleanup.
  cleanup();
  uninstallChromeMock();
  localStorage.clear();
});

function typeName(name: string): void {
  fireEvent.change(screen.getByLabelText("Tên hiển thị"), { target: { value: name } });
}

function typeServer(server: string): void {
  fireEvent.change(screen.getByLabelText(/Máy chủ ReadHead/), { target: { value: server } });
}

describe("nextStep transitions (pure)", () => {
  it("walks auth → done (JWT handoff); dev-User-ID steps still walk when seeded", () => {
    expect(nextStep("auth")).toBe("done");
    expect(nextStep("profile")).toBe("recovery");
    expect(nextStep("recovery")).toBe("done");
    expect(nextStep("done")).toBe("done");
  });
});

describe("AuthStep — Web Portal token handoff (FE-37, Spec v2 §5/§2.6)", () => {
  async function seedAuthStep(): Promise<void> {
    await saveOnboardingState({ step: "auth" });
  }

  it("mounts FIRST with the deep-link UI and no profile form", async () => {
    await seedAuthStep();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Đăng nhập \/ Đăng ký qua Web Portal/ })).toBeTruthy(),
    );
    expect(screen.queryByLabelText("Tên hiển thị")).toBeNull();
    expect(screen.getByText(/token handoff/)).toBeTruthy();
  });

  it("deep-links the Web Portal /login tab and shows the waiting state", async () => {
    await seedAuthStep();
    const handles = installChromeMock();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Đăng nhập \/ Đăng ký qua Web Portal/ })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Đăng nhập \/ Đăng ký qua Web Portal/ }));
    expect(handles.createdTabs).toHaveLength(1);
    expect(handles.createdTabs[0].url).toBe("http://localhost:5174/login?ext_version=0.1.0");
    await waitFor(() => expect(screen.getByText(/hoàn tất đăng nhập ở đó/)).toBeTruthy());
  });

  it("auto-advances when the verified handoff broadcast arrives", async () => {
    await seedAuthStep();
    installChromeMock();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Đăng nhập \/ Đăng ký qua Web Portal/ })).toBeTruthy(),
    );
    const listeners = (
      chrome.runtime.onMessage as unknown as {
        listeners: Array<(message: unknown) => void>;
      }
    ).listeners;
    expect(listeners.length).toBeGreaterThan(0);
    listeners.forEach((listener) =>
      listener({ type: "AUTH_HANDOFF_COMPLETED", user_id: "user-1" }),
    );
    // "tiếp tục wizard" — the verified JWT handoff mirrors the user id into
    // the identity store and SKIPS the dev-User-ID profile step (POST
    // /profiles is unregistered in JWT mode) — straight to Done, persisted.
    await waitFor(() => expect(screen.getByText(/Sẵn sàng đọc!/)).toBeTruthy());
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().identity?.userId).toBe("user-1");
    expect((await readOnboardingState()).step).toBe("done");
  });

  it("heals a stale persisted dev-User-ID step once a JWT session exists", async () => {
    // Regression (owner validation 2026-12-13): the wizard dead-ended on the
    // profile step (POST /profiles → 404 in JWT mode) with tokens already
    // stored — reopening must heal forward to Done, not re-offer the form.
    localStorage.setItem(STORAGE_KEYS.extensionRefresh, JSON.stringify("persisted-refresh"));
    apiMock.mockResolvedValueOnce({ access_token: "a", refresh_token: "r", expires_in: 900 });
    apiMock.mockResolvedValueOnce(makeUser());
    try {
      render(<OnboardingWizard onComplete={() => undefined} />);
      await waitFor(() => expect(screen.getByText(/Sẵn sàng đọc!/)).toBeTruthy());
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().identity?.userId).toBe(makeUser().id);
      expect((await readOnboardingState()).step).toBe("done");
    } finally {
      localStorage.removeItem(STORAGE_KEYS.extensionRefresh);
    }
  });

  it("shows the connected resume state when a session already exists", async () => {
    await seedAuthStep();
    localStorage.setItem("readhead_ext_refresh", JSON.stringify("persisted-refresh"));
    try {
      render(<OnboardingWizard onComplete={() => undefined} />);
      await waitFor(() => expect(screen.getByText(/Đã kết nối/)).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Tiếp tục/ }));
      // Resume path: no user_id rides on a stored session — the wizard
      // re-resolves via refresh+verify; the bare apiMock (undefined) makes
      // that resolve to "no identity", the wizard still lands on Done.
      await waitFor(() => expect(screen.getByText(/Sẵn sàng đọc!/)).toBeTruthy());
      expect((await readOnboardingState()).step).toBe("done");
    } finally {
      localStorage.removeItem("readhead_ext_refresh");
    }
  });
});

describe("ProfileStep — create path", () => {
  it("mounts the profile form (no login-style flash, never a workspace)", async () => {
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    expect(screen.getByText("Thiết lập ReadHead")).toBeTruthy();
  });

  it("rejects an empty name inline without calling the API", async () => {
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await flush();
    expect(screen.getByText("Nhập tên hiển thị của bạn.")).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid server address inline", async () => {
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("Minh");
    typeServer("not a url");
    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await flush();
    expect(screen.getByText(/địa chỉ máy chủ đầy đủ/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  /** Only the POST /profiles calls (refreshUser's GET /users/me is noise). */
  function profileCalls(): Array<
    [string, { json: Record<string, string>; apiOrigin?: string; public?: boolean }]
  > {
    return apiMock.mock.calls.filter(([url]) => url === "/profiles") as Array<
      [string, { json: Record<string, string>; apiOrigin?: string; public?: boolean }]
    >;
  }

  it("POSTs full_name + client-generated profile_id and advances to recovery", async () => {
    apiMock.mockResolvedValueOnce(makeUser());
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("  Minh Đọc Sách  ");
    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());

    expect(profileCalls()).toHaveLength(1);
    const [, init] = profileCalls()[0];
    expect(init.public).toBe(true);
    expect(init.json.full_name).toBe("Minh Đọc Sách"); // trimmed
    expect(init.json.profile_id).toMatch(/^[0-9a-f-]{36}$/);
    // Identity persisted with the server-assigned user id.
    expect(useAuthStore.getState().identity?.userId).toBe("11111111-2222-4333-8444-555555555555");
    // The wizard persisted the transition (MV3 safety).
    expect((await readOnboardingState()).step).toBe("recovery");
  });

  it("REUSES the same profile_id across network-failure retries", async () => {
    apiMock
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(makeUser());
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("Minh");

    const ids: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
      await flush();
      await flush();
      const calls = profileCalls();
      if (calls.length > attempt) ids.push(calls[attempt][1].json.profile_id);
    }
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(ids[1]); // same UUID across retries (no duplicate records)
    expect(ids[1]).toBe(ids[2]);
    // Final state: wizard reached recovery after the successful retry.
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());
  });

  it("mints a FRESH profile_id after 409 PROFILE_ID_CONFLICT", async () => {
    const conflict = new ApiError(409, { code: "PROFILE_ID_CONFLICT", detail: "conflict" });
    apiMock.mockRejectedValueOnce(conflict).mockResolvedValueOnce(makeUser());
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("Minh");

    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await flush();
    expect(screen.getByText(/bấm thử lại để dùng mã mới/)).toBeTruthy();

    // Values are kept on failure.
    expect((screen.getByLabelText("Tên hiển thị") as HTMLInputElement).value).toBe("Minh");

    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());

    const calls = profileCalls();
    expect(calls[0][1].json.profile_id).not.toBe(calls[1][1].json.profile_id);
  });

  it("blocks submission offline with the offline banner and keeps values", async () => {
    useNetworkStore.setState({ online: false });
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("Minh");
    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await flush();
    expect(screen.getByText(/Bạn đang ngoại tuyến/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Tên hiển thị") as HTMLInputElement).value).toBe("Minh");
  });

  it("sends a custom server as the per-request apiOrigin", async () => {
    apiMock.mockResolvedValueOnce(makeUser());
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    typeName("Minh");
    typeServer("https://readhead.example.com/");
    fireEvent.click(screen.getByRole("button", { name: /Tạo hồ sơ & bắt đầu/ }));
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());
    const [, init] = profileCalls()[0];
    expect(init.apiOrigin).toBe("https://readhead.example.com");
    // The override is persisted on the identity for every later request.
    expect(useAuthStore.getState().identity?.apiOrigin).toBe("https://readhead.example.com");
  });
});

describe("ProfileStep — restore path (Đã có hồ sơ)", () => {
  function switchToRestore(): void {
    fireEvent.click(screen.getByRole("tab", { name: "Đã có hồ sơ" }));
  }

  it("rejects a malformed Recovery ID inline", async () => {
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    switchToRestore();
    fireEvent.change(screen.getByLabelText("Mã khôi phục hồ sơ"), { target: { value: "not-a-uuid" } });
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục hồ sơ" }));
    await flush();
    expect(screen.getByText(/không đúng định dạng UUID/)).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("restores via Recovery ID + server, verifies with GET /users/me", async () => {
    apiMock.mockResolvedValueOnce(makeUser()); // refreshUser probe
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    switchToRestore();
    fireEvent.change(screen.getByLabelText("Mã khôi phục hồ sơ"), {
      target: { value: "99999999-8888-4777-8666-555555555555" },
    });
    typeServer("https://readhead.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục hồ sơ" }));
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());

    expect(useAuthStore.getState().identity).toEqual({
      userId: "99999999-8888-4777-8666-555555555555",
      apiOrigin: "https://readhead.example.com",
    });
    // Verification probe ran (GET /users/me — the apiClient resolves the
    // per-profile origin from the persisted identity, not per-request).
    expect(apiMock.mock.calls.filter(([url]) => url === "/users/me").length).toBeGreaterThan(0);
  });

  it("rolls the identity back on 404 USER_NOT_FOUND and stays on the step", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(404, { code: "USER_NOT_FOUND", detail: "no such user" }),
    );
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    switchToRestore();
    fireEvent.change(screen.getByLabelText("Mã khôi phục hồ sơ"), {
      target: { value: "99999999-8888-4777-8666-555555555555" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục hồ sơ" }));
    await flush();
    expect(screen.getByText(/Không tìm thấy hồ sơ với mã này/)).toBeTruthy();
    // Rollback: no half-committed identity.
    expect(useAuthStore.getState().identity).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(localStorage.getItem(STORAGE_KEYS.auth)).toBeNull();
  });
});

describe("Recovery step", () => {
  async function mountAtRecovery(): Promise<void> {
    await saveOnboardingState({ step: "recovery", draft: { serverAddress: "https://srv.example" } });
    useAuthStore.setState({
      identity: { userId: "11111111-2222-4333-8444-555555555555", apiOrigin: undefined },
      isAuthenticated: true,
      user: makeUser(),
    });
  }

  it("gates 'Tiếp tục' behind the save confirmation checkbox", async () => {
    await mountAtRecovery();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Mã khôi phục hồ sơ của bạn")).toBeTruthy());

    const next = screen.getByRole("button", { name: "Tiếp tục" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(next.disabled).toBe(false);

    fireEvent.click(next);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());
    expect((await readOnboardingState()).step).toBe("done");
  });

  it("displays the recovery id and server for saving", async () => {
    await mountAtRecovery();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByText("11111111-2222-4333-8444-555555555555")).toBeTruthy(),
    );
    expect(screen.getByText("https://srv.example")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy mã/ })).toBeTruthy();
  });
});

describe("Done step — the ONLY writer of onboarding_completed", () => {
  it("writes onboarding_completed + clears the draft and calls onComplete", async () => {
    await saveOnboardingState({ step: "done", draft: { profileId: "1111" } });
    useAuthStore.setState({
      identity: { userId: "11111111-2222-4333-8444-555555555555", apiOrigin: undefined },
      isAuthenticated: true,
      user: makeUser({ full_name: "Minh Đọc Sách" }),
    });
    const onComplete = vi.fn();
    render(<OnboardingWizard onComplete={onComplete} />);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu đọc" }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    const persisted = await readOnboardingState();
    expect(persisted.onboarding_completed).toBe(true);
    expect(persisted.draft).toEqual({});
  });

  it("surfaces an inline error and does NOT complete when the identity mirror fails", async () => {
    // Regression (owner validation 2026-12-13): a failed heal left the
    // wizard on Done with `authed=false` — clicking "Bắt đầu đọc" re-rendered
    // the wizard via the auth gate and the button looked dead.
    await saveOnboardingState({ step: "done", draft: { profileId: "1111" } });
    const onComplete = vi.fn();
    render(<OnboardingWizard onComplete={onComplete} />);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu đọc" }));
    // apiMock is dead (mockReset → undefined) → refresh+verify throws → the
    // wizard must show WHY instead of silently looping, and offer the
    // re-handoff path (a fresh portal handoff carries fresh tokens).
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(onComplete).not.toHaveBeenCalled();
    expect((await readOnboardingState()).onboarding_completed).toBe(false);

    // Re-login escapes the dead-end: back to the auth step, where the
    // portal handoff listener takes over again.
    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập lại qua Web Portal" }));
    expect(await screen.findByText("Đăng nhập ReadHead")).toBeTruthy();
    expect((await readOnboardingState()).step).toBe("auth");
  });

  it("shows the summary with the profile name and the BYOK portal pointer", async () => {
    await saveOnboardingState({ step: "done" });
    useAuthStore.setState({ user: makeUser({ full_name: "Minh Đọc Sách" }) });
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());
    expect(screen.getByText(/Hồ sơ của Minh Đọc Sách/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /Cài đặt Web Portal/ }) as HTMLAnchorElement;
    expect(link.href).toContain("/settings");
    expect(link.target).toBe("_blank");
  });

  it("RE-MIRRORS the identity when a handoff arrives for a DIFFERENT user", async () => {
    // Regression (owner validation 2026-12-13): the early isAuthenticated
    // return let a STALE identity (a previous test account) shadow a fresh
    // portal handoff — the panel kept sending the OLD user's X-User-ID, so
    // GET /api-keys returned an empty list ("Chưa có key nào") even though
    // the real account owned an active key. A live handoff always wins.
    await saveOnboardingState({ step: "done", draft: { profileId: "1111" } });
    useAuthStore.setState({
      identity: { userId: "stale-test-user" },
      isAuthenticated: true,
      user: makeUser({ full_name: "Tài Khoản Cũ" }),
    });
    installChromeMock();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());

    const listeners = (
      chrome.runtime.onMessage as unknown as {
        listeners: Array<(message: unknown) => void>;
      }
    ).listeners;
    listeners.forEach((listener) =>
      listener({ type: "AUTH_HANDOFF_COMPLETED", user_id: "real-user-66f6" }),
    );

    await waitFor(() =>
      expect(useAuthStore.getState().identity?.userId).toBe("real-user-66f6"),
    );
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it("does not clobber the identity when a handoff carries the SAME user", async () => {
    await saveOnboardingState({ step: "done", draft: { profileId: "1111" } });
    useAuthStore.setState({
      identity: { userId: "same-user", apiOrigin: "https://srv.example" },
      isAuthenticated: true,
    });
    installChromeMock();
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByText("Sẵn sàng đọc!")).toBeTruthy());

    const listeners = (
      chrome.runtime.onMessage as unknown as {
        listeners: Array<(message: unknown) => void>;
      }
    ).listeners;
    listeners.forEach((listener) =>
      listener({ type: "AUTH_HANDOFF_COMPLETED", user_id: "same-user" }),
    );
    await flush();
    // Same user → the mirror is untouched (apiOrigin override preserved).
    expect(useAuthStore.getState().identity?.userId).toBe("same-user");
    expect(useAuthStore.getState().identity?.apiOrigin).toBe("https://srv.example");
  });
});

describe("Resume mid-wizard (MV3 worker-death safety)", () => {
  it("reopens at the persisted step with the name draft intact", async () => {
    await saveOnboardingState({
      step: "profile",
      draft: { fullName: "Draft Minh", mode: "create" },
    });
    render(<OnboardingWizard onComplete={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("Tên hiển thị")).toBeTruthy());
    expect((screen.getByLabelText("Tên hiển thị") as HTMLInputElement).value).toBe("Draft Minh");
  });
});
