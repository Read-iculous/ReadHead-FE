import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectScreen } from "./ConnectScreen";
import { api } from "@/shared/services/apiClient";
import { writeSession } from "@/shared/services/session";
vi.mock("@/shared/services/apiClient", async (original) => ({
  ...(await original<typeof import("@/shared/services/apiClient")>()),
  api: vi.fn(),
}));
vi.mock("@/shared/services/session", () => ({ writeSession: vi.fn() }));
const userId = "7694e4e8-3c9c-4a4b-9fb5-748e21c7af73";
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api).mockResolvedValue({
    data: { id: userId, full_name: "Reader" },
  });
  vi.mocked(writeSession).mockResolvedValue();
});
afterEach(cleanup);
function enterName() {
  fireEvent.change(screen.getByLabelText("Tên hiển thị"), {
    target: { value: "  Reader  " },
  });
  fireEvent.change(screen.getByLabelText("Máy chủ ReadHead"), {
    target: { value: "https://shared.example.test/" },
  });
}
it("creates a named profile and remembers its selected backend and returned ID", async () => {
  render(<ConnectScreen />);
  enterName();
  fireEvent.click(screen.getByRole("button", { name: "Tạo hồ sơ & bắt đầu" }));
  await waitFor(() =>
    expect(writeSession).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
        apiOrigin: "https://shared.example.test",
      }),
    ),
  );
  expect(api).toHaveBeenCalledWith(
    "/profiles",
    expect.objectContaining({
      method: "POST",
      public: true,
      apiOrigin: "https://shared.example.test",
      json: {
        full_name: "Reader",
        profile_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    }),
  );
  expect(api).toHaveBeenCalledTimes(1);
});
it("retains name and setup ID after a failure, with no automatic retry", async () => {
  vi.mocked(api).mockRejectedValueOnce(new Error("Mất kết nối"));
  render(<ConnectScreen />);
  enterName();
  fireEvent.click(screen.getByRole("button", { name: "Tạo hồ sơ & bắt đầu" }));
  await screen.findByRole("alert");
  expect(api).toHaveBeenCalledTimes(1);
  expect(writeSession).not.toHaveBeenCalled();
  expect(
    (screen.getByLabelText("Tên hiển thị") as HTMLInputElement).value,
  ).toBe("  Reader  ");
  const first = vi.mocked(api).mock.calls[0][1]?.json;
  fireEvent.click(screen.getByRole("button", { name: "Tạo hồ sơ & bắt đầu" }));
  await waitFor(() => expect(writeSession).toHaveBeenCalledTimes(1));
  expect(vi.mocked(api).mock.calls[1][1]?.json).toEqual(first);
});
it("restores only by an explicit profile ID, not a display-name lookup", async () => {
  render(<ConnectScreen />);
  fireEvent.click(screen.getByRole("button", { name: "Đã có hồ sơ" }));
  fireEvent.change(screen.getByLabelText("Mã hồ sơ (User ID)"), {
    target: { value: userId },
  });
  fireEvent.click(screen.getByRole("button", { name: "Kết nối hồ sơ" }));
  await waitFor(() => expect(writeSession).toHaveBeenCalledTimes(1));
  expect(api).toHaveBeenCalledWith(
    "/users/me",
    expect.objectContaining({ public: true, headers: { "X-User-ID": userId } }),
  );
});
it("rejects server URLs containing credentials or API paths before sending data", async () => {
  render(<ConnectScreen />);
  enterName();
  fireEvent.change(screen.getByLabelText("Máy chủ ReadHead"), {
    target: { value: "https://shared.example.test/api/v1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Tạo hồ sơ & bắt đầu" }));
  await screen.findByRole("alert");
  expect(api).not.toHaveBeenCalled();
});
