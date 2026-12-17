/**
 * HomePage (Trang chủ = Help Center, §3) tests (FE-38): guidance cards from
 * the bundled docs, search + zero-result empty state (never blank), the
 * version-drift banner rule (MAJOR drift only) and the FE-37 connect card
 * discipline — detection only on load; the token handoff fires strictly on
 * the explicit button press; a missing extension shows install guidance.
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  detectExtension: vi.fn(),
  sendTokenHandoff: vi.fn(),
  buildHandoffFallbackUrl: vi.fn(() => "chrome-extension://extid/src/extension/handoff/index.html#x=1"),
  getAccessToken: vi.fn(() => "access-1"),
  getRefreshToken: vi.fn(() => "refresh-1"),
}));

vi.mock("@/web/auth/extensionHandoff", () => mocks);
vi.mock("@/web/auth/tokenStore", () => ({ getAccessToken: mocks.getAccessToken, getRefreshToken: mocks.getRefreshToken }));

import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { DOC_ARTICLES } from "@/web/docs/articles";
import { HomePage } from "@/web/pages/home/HomePage";
// Initialize the shared i18n instance (default vi) — HomePage now routes all
// copy through `web.home.*` keys (validation 2026-12-13).
import "@/shared/i18n";

afterEach(cleanup);

function renderHome(initialPath = "/"): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/docs/:articleId" element={<p>DOC-ARTICLE</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // The connected-once flag (rh.web.extension_handoff_sent) persists in
  // jsdom across tests — every test below exercises the FIRST-visit flow,
  // so the storage must start clean.
  localStorage.clear();
  mocks.detectExtension.mockReset().mockResolvedValue("extid");
  mocks.sendTokenHandoff.mockReset().mockResolvedValue(true);
  useWebAuthStore.setState({
    status: "authed",
    user: { id: "u1", email: "r@example.test", full_name: null, role: "user" },
  } as Parameters<typeof useWebAuthStore.setState>[0]);
});

describe("HomePage — Help Center (FE-38 §3)", () => {
  it("renders the bundled guidance cards (offline-first) and the sub-page nav", async () => {
    renderHome();
    expect(screen.getByRole("heading", { name: "Trung tâm trợ giúp ReadHead" })).toBeTruthy();
    // One card per bundled FE-22 article, plus the search box.
    expect(screen.getAllByRole("link", { name: /Xem bài viết/ }).length).toBe(DOC_ARTICLES.length);
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cài đặt" })).toBeTruthy();
  });

  it("searches live and shows the zero-result empty state — never blank", async () => {
    const user = userEvent.setup();
    renderHome();
    await user.type(screen.getByLabelText("Tìm kiếm tài liệu"), "OpenAI");
    // The BYOK guide surfaces as a search hit IN ADDITION to its static card.
    expect((await screen.findAllByText(/BYOK/)).length).toBeGreaterThanOrEqual(2);
    await user.clear(screen.getByLabelText("Tìm kiếm tài liệu"));
    await user.type(screen.getByLabelText("Tìm kiếm tài liệu"), "zzzqqqxxx");
    expect(await screen.findByText(/Không có bài nào khớp từ khóa/)).toBeTruthy();
  });

  it("warns on MAJOR version drift only (dismissible)", async () => {
    renderHome("/?ext_version=1.0.0");
    expect(await screen.findByText(/phiên bản cũ/)).toBeTruthy();
    cleanup();
    renderHome("/?ext_version=0.9.9");
    expect(screen.queryByText(/phiên bản cũ/)).toBeNull();
  });

  it("honours drift_dismissed=1 from the URL (dismiss survives reload, F-L11)", async () => {
    renderHome("/?ext_version=1.0.0&drift_dismissed=1");
    await screen.findByText(/Trung tâm trợ giúp ReadHead/);
    expect(screen.queryByText(/phiên bản cũ/)).toBeNull();
  });

  it("keeps the banner dismissed for the whole session and warns again on a NEW version (F04-C5)", async () => {
    const user = userEvent.setup();
    sessionStorage.clear();
    renderHome("/?ext_version=1.0.0");
    await user.click(await screen.findByRole("button", { name: "Đã hiểu" }));
    cleanup();
    // same session, any URL → stays quiet
    renderHome("/");
    await screen.findByText(/Trung tâm trợ giúp ReadHead/);
    expect(screen.queryByText(/phiên bản cũ/)).toBeNull();
    cleanup();
    // a NEW extension major → warns again
    renderHome("/?ext_version=2.0.0");
    expect(await screen.findByText(/phiên bản cũ/)).toBeTruthy();
    sessionStorage.clear();
  });

  it("shows install guidance when no extension is detected (token UI hidden)", async () => {
    mocks.detectExtension.mockResolvedValue(null);
    renderHome();
    expect(await screen.findByText(/Chưa phát hiện extension ReadHead/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kết nối với extension" })).toBeNull();
    expect(mocks.sendTokenHandoff).not.toHaveBeenCalled();
  });

  it("sends the handoff ONLY on the explicit button press", async () => {
    const user = userEvent.setup();
    renderHome();
    const button = await screen.findByRole("button", { name: "Kết nối với extension" });
    expect(mocks.sendTokenHandoff).not.toHaveBeenCalled(); // detection ≠ delivery
    await user.click(button);
    // Owner UX 2026-12-16: on success the card collapses immediately into
    // the slim "Đã kết nối" row (and is remembered for future visits).
    expect(await screen.findByText("Đã kết nối")).toBeTruthy();
    expect(mocks.sendTokenHandoff).toHaveBeenCalledWith("extid", {
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 3600,
    });
  });

  it("collapses the connect card to a connected row once the handoff succeeded (owner UX 2026-12-16)", async () => {
    localStorage.setItem("rh.web.extension_handoff_sent", "1");
    renderHome();
    expect(await screen.findByText("Đã kết nối")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kết nối với extension" })).toBeNull();
    expect(mocks.sendTokenHandoff).not.toHaveBeenCalled(); // remembered ≠ auto-handoff
    // A manual re-send stays available (token expiry / reinstall edge case).
    expect(screen.getByRole("button", { name: "Gửi lại phiên kết nối" })).toBeTruthy();
  });

  it("offers the handoff.html fallback when direct delivery fails", async () => {
    const user = userEvent.setup();
    mocks.sendTokenHandoff.mockResolvedValue(false);
    renderHome();
    await user.click(await screen.findByRole("button", { name: "Kết nối với extension" }));
    expect(await screen.findByText(/không gửi được phiên trực tiếp/i)).toBeTruthy();
  });
});
