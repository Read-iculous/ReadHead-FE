import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setInterfaceLanguage } from "@/shared/i18n";
import { AdminLayout } from "../AdminLayout";

beforeEach(() => setInterfaceLanguage("vi"));
afterEach(() => {
  cleanup();
  setInterfaceLanguage("vi");
});

function renderLayout() {
  render(
    <MemoryRouter initialEntries={["/admin/telemetry"]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="telemetry" element={<p>Telemetry content</p>} />
          <Route path="users" element={<p>Users content</p>} />
        </Route>
        <Route path="/account" element={<p>Account content</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AdminLayout", () => {
  it("keeps admin navigation working and exposes the account destination", async () => {
    const user = userEvent.setup();
    renderLayout();
    expect(screen.getByRole("heading", { name: "Quản trị hệ thống" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Trang chủ" }).getAttribute("href")).toBe("/");
    await user.click(screen.getByRole("link", { name: "Người dùng" }));
    expect(screen.getByText("Users content")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Người dùng" }).getAttribute("aria-current")).toBe("page");
    await user.click(screen.getByRole("link", { name: "Tài khoản" }));
    expect(screen.getByText("Account content")).toBeTruthy();
  });

  it("translates the new header and navigation in English", () => {
    setInterfaceLanguage("en");
    renderLayout();
    expect(screen.getByRole("heading", { name: "System administration" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Admin navigation" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Users" })).toBeTruthy();
  });
});
