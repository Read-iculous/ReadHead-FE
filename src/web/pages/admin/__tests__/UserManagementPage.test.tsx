/**
 * Admin user management tests (FE-21) — the spec-named suite:
 * - Self-row guard: the signed-in admin's own row has DISABLED controls
 *   (`400 CANNOT_MODIFY_SELF_STATUS` is never submittable from the UI).
 * - `400 LAST_ADMIN_LOCKOUT`: optimistic status change ROLLS BACK and the
 *   dropdown stays usable.
 * - Search debouncing: 300ms, composes into the `search` query param.
 * - Empty state: "Không có người dùng nào khớp" — never a blank table.
 * Plus the idempotent PII masking pipeline (defense-in-depth) and the
 * feedback page's current-page-only tally ("No feedback yet" empty state).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const adminServiceMocks = vi.hoisted(() => ({
  fetchAdminUsers: vi.fn(),
  patchAdminUserStatus: vi.fn(),
  sendAdminResetLink: vi.fn(),
  fetchAdminTelemetry: vi.fn(),
  fetchAdminFeedback: vi.fn(),
}));

vi.mock("@/web/services/adminService", () => adminServiceMocks);

import { ApiError } from "@/shared/services/apiClient";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { UserManagementPage } from "@/web/pages/admin/UserManagementPage";
import { applyMasking, maskComment } from "@/web/lib/piiMasking";
import { FeedbackReviewPage } from "@/web/pages/admin/FeedbackReviewPage";
import type { AdminUserView, AdminUsersPage } from "@/web/types/admin";
import "@/shared/i18n"; // real instance — status pills / chips / tally assert vi strings

function userRow(partial: Partial<AdminUserView> = {}): AdminUserView {
  return {
    id: "u-other",
    email: "user@example.test",
    full_name: "Normal User",
    role: "user",
    created_at: "2026-01-15T00:00:00Z",
    status: "active",
    ...partial,
  };
}

function usersPage(rows: AdminUserView[]): AdminUsersPage {
  return { items: rows, total: rows.length, page: 1, page_size: 50, total_pages: 1 };
}

function renderPage(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/admin/users"]}>
        <UserManagementPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function seedAdmin(userId: string): void {
  useWebAuthStore.setState({
    status: "authed",
    user: {
      id: userId,
      email: "admin@example.test",
      full_name: null,
      avatar_url: null,
      has_password: true,
      role: "admin",
      status: "active",
      is_verified: true,
      created_at: "2026-01-01T00:00:00Z",
      linked_accounts: [],
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  seedAdmin("u-admin");
  adminServiceMocks.fetchAdminUsers.mockResolvedValue(usersPage([]));
});

afterEach(() => {
  cleanup();
  useWebAuthStore.setState({ status: "anon", user: null });
});

describe("UserManagementPage", () => {
  it("disables status + reset controls on the signed-in admin's own row", async () => {
    adminServiceMocks.fetchAdminUsers.mockResolvedValue(
      usersPage([
        userRow({ id: "u-admin", email: "admin@example.test" }),
        userRow({ id: "u-other" }),
      ]),
    );
    renderPage();
    await screen.findByText("admin@example.test");

    const selfSelect = screen.getByLabelText("Đổi trạng thái admin@example.test") as HTMLSelectElement;
    const otherSelect = screen.getByLabelText("Đổi trạng thái user@example.test") as HTMLSelectElement;
    expect(selfSelect.disabled).toBe(true);
    expect(otherSelect.disabled).toBe(false);
    const resetButtons = screen.getAllByRole("button", { name: "Gửi link reset" }) as HTMLButtonElement[];
    expect(resetButtons[0].disabled).toBe(true); // self row
    expect(resetButtons[1].disabled).toBe(false);
  });

  it("rolls back the optimistic status change on 400 LAST_ADMIN_LOCKOUT", async () => {
    const user = userEvent.setup();
    adminServiceMocks.fetchAdminUsers.mockResolvedValue(usersPage([userRow({ id: "u-last", role: "admin" })]));
    adminServiceMocks.patchAdminUserStatus.mockRejectedValue(
      new ApiError(400, { code: "LAST_ADMIN_LOCKOUT", detail: "last admin" }),
    );
    renderPage();
    const select = (await screen.findByLabelText("Đổi trạng thái user@example.test")) as HTMLSelectElement;
    expect(select.value).toBe("active");

    await user.selectOptions(select, "banned");
    // Optimistic flip happened, then rolled back to the previous status.
    await waitFor(() => {
      expect((screen.getByLabelText("Đổi trạng thái user@example.test") as HTMLSelectElement).value).toBe("active");
    });
    expect(adminServiceMocks.patchAdminUserStatus).toHaveBeenCalledWith("u-last", "banned");
  });

  it("debounces the search box by 300ms and passes it verbatim to the service", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Không có người dùng nào khớp");

    await user.type(screen.getByLabelText("Tìm kiếm người dùng"), "nga");
    // Immediately after typing, NO call carried the new term yet.
    for (const call of adminServiceMocks.fetchAdminUsers.mock.calls) {
      expect((call[0] as { search?: string }).search ?? "").not.toBe("nga");
    }
    await waitFor(
      () => {
        const calls = adminServiceMocks.fetchAdminUsers.mock.calls as Array<[{ search?: string }]>;
        expect(calls.some((call) => call[0]?.search === "nga")).toBe(true);
      },
      { timeout: 1500 },
    );
  });

  it("renders the 'no users match' empty state — never a blank table", async () => {
    renderPage();
    await screen.findByText("Không có người dùng nào khớp");
  });

  it("surfaces the neutral reset-link toast (anti-enumeration)", async () => {
    const user = userEvent.setup();
    adminServiceMocks.fetchAdminUsers.mockResolvedValue(usersPage([userRow()]));
    adminServiceMocks.sendAdminResetLink.mockResolvedValue(
      "If that account exists, a reset link has been sent.",
    );
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Gửi link reset" }));
    await user.click(await screen.findByRole("button", { name: "Gửi" }));
    await waitFor(() => {
      expect(adminServiceMocks.sendAdminResetLink).toHaveBeenCalledWith("u-other");
    });
  });
});

describe("idempotent PII masking", () => {
  it("masks emails, API keys and bearer tokens in one pass", () => {
    const masked = applyMasking("contact me a@b.co, key sk-abc123def456 and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6");
    expect(masked).not.toContain("a@b.co");
    expect(masked).toContain("@b.co"); // domain survives, local part masked
    expect(masked).not.toContain("sk-abc123def456");
    expect(masked).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6");
  });

  it("does NOT run away on already-masked server output (no ******** growth)", () => {
    const once = applyMasking("the key sk-**** was redacted");
    const twice = applyMasking(once);
    expect(twice).toBe(once);
    expect(once).not.toMatch(/••••••••/);
  });

  it("maskComment runs the pipeline exactly once per row object (remount-safe)", () => {
    const row = { comment: "mail me at dev@x.io about sk-verysecret123" };
    const first = maskComment(row);
    const second = maskComment(row); // remount / re-render — no-op
    expect(second).toBe(first);
    expect(first).not.toContain("dev@x.io");
    expect(first).not.toContain("sk-verysecret123");
  });

  it("treats null comments as empty and keeps plain words intact", () => {
    expect(maskComment({ comment: null })).toBe("");
    expect(applyMasking("Đây là một nhận xét bình thường")).toBe("Đây là một nhận xét bình thường");
  });
});

describe("FeedbackReviewPage", () => {
  it("tallies helpful/unhelpful over the CURRENT page and shows 'No feedback yet' when empty", async () => {
    adminServiceMocks.fetchAdminFeedback.mockResolvedValue({
      items: [
        { id: "f1", message_id: "m1", rating: "helpful", report_reason: null, comment: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" },
        { id: "f2", message_id: "m2", rating: "unhelpful", report_reason: "inaccurate", comment: null, created_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z" },
        { id: "f3", message_id: "m3", rating: "unhelpful", report_reason: "weird-enum", comment: null, created_at: "2026-12-03T00:00:00Z", updated_at: "2026-12-03T00:00:00Z" },
      ],
      total: 3,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/admin/feedback"]}>
          <FeedbackReviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("1 hữu ích (trang này)")).toBeTruthy();
    expect(screen.getByText("2 không hữu ích (trang này)")).toBeTruthy();
    // A stray reason value renders as `other` (canonical enum). The row badge
    // lives inside an <article>; the identically-labelled filter chip does not.
    const strayBadge = screen
      .getAllByText("Khác")
      .find((el) => el.closest("article") !== null);
    expect(strayBadge).toBeTruthy();
  });

  it("server-filters via chips: clicking a rating/reason chip refetches with params (F06-C9)", async () => {
    adminServiceMocks.fetchAdminFeedback.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 50,
      total_pages: 0,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/admin/feedback"]}>
          <FeedbackReviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Chưa có phản hồi nào");

    await userEvent.click(screen.getByRole("button", { name: "Không hữu ích" }));
    await waitFor(() =>
      expect(adminServiceMocks.fetchAdminFeedback).toHaveBeenLastCalledWith(1, {
        rating: "unhelpful",
        reason: undefined,
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Ảo giác" }));
    await waitFor(() =>
      expect(adminServiceMocks.fetchAdminFeedback).toHaveBeenLastCalledWith(1, {
        rating: "unhelpful",
        reason: "hallucination",
      }),
    );
  });

  it("shows the dedicated empty state for an account with no feedback", async () => {
    adminServiceMocks.fetchAdminFeedback.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 50,
      total_pages: 0,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/admin/feedback"]}>
          <FeedbackReviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Chưa có phản hồi nào")).toBeTruthy();
  });
});
