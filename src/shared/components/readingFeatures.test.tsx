import "fake-indexeddb/auto";
import { writeSession } from "@/shared/services/session";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QuizView } from "./QuizView";
import { LibraryView } from "./LibraryView";
import { Feedback } from "./Feedback";
import { api, ApiError } from "@/shared/services/apiClient";
import { useAuthStore } from "@/shared/stores/authStore";
import type { PageContent } from "@/shared/types/messages";
vi.mock("@/shared/services/apiClient", async (original) => ({
  ...(await original<typeof import("@/shared/services/apiClient")>()),
  api: vi.fn(),
}));
const source: PageContent = {
  url: "https://example.com/a",
  title: "Bài đọc A",
  text: "Một bài đọc với ít nhất hai mươi từ để tạo câu hỏi kiểm tra mức độ hiểu và khả năng ghi nhớ của người đọc.",
  selection: "",
  truncated: false,
};
const questions = [1, 2, 3].map((id) => ({
  question_id: id,
  question_text: `Câu hỏi ${id}?`,
  options: ["Lựa chọn A", "Lựa chọn B", "Lựa chọn C", "Lựa chọn D"],
}));
const empty = {
  data: { items: [], total: 0, total_pages: 0, page: 1, page_size: 12 },
};
function mount(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, networkMode: "always" },
    },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(node, { wrapper });
}
const quizProps = {
  workspaceKey: "tab-a:normal",
  page: source,
  privateMode: false,
  enabled: true,
  canGenerate: true,
  onRead: vi.fn(),
  loading: false,
};
beforeEach(async () => {
  await writeSession({ userId: "user-a", identity: "identity-a" });
  vi.clearAllMocks();
  useAuthStore.setState({
    ready: true,
    session: { userId: "user-a", identity: "identity-a" },
  });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/ai/check-sensitive")
      return { data: { blocked_by_policy: false } };
    if (path === "/quiz/generate")
      return { data: { quiz_id: "quiz-a", questions } };
    if (path === "/quiz/quiz-a/submit")
      return {
        data: {
          score: 3,
          total: 3,
          review: questions.map((question) => ({
            question_id: question.question_id,
            selected_option: 0,
            correct_option: 0,
            is_correct: true,
            explanation: "Theo bài đọc.",
          })),
        },
      };
    return empty;
  });
});
afterEach(cleanup);
it("requires all quiz answers, submits zero-based values once and shows explanations", async () => {
  const user = userEvent.setup();
  mount(<QuizView {...quizProps} />);
  await user.click(
    screen.getByRole("button", { name: "Tạo quiz từ bài đang đọc" }),
  );
  const submit = await screen.findByRole("button", {
    name: "Nộp bài & xem lời giải",
  });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  for (const radio of screen.getAllByRole("radio", { name: "Lựa chọn A" }))
    await user.click(radio);
  expect((submit as HTMLButtonElement).disabled).toBe(false);
  await user.click(submit);
  await screen.findByText("Bạn nắm bài rất tốt!");
  expect(api).toHaveBeenCalledWith(
    "/quiz/quiz-a/submit",
    expect.objectContaining({ json: { answers: { "1": 0, "2": 0, "3": 0 } } }),
  );
  expect(screen.getAllByText("Theo bài đọc.")).toHaveLength(3);
  expect(
    screen.queryByRole("button", { name: "Nộp bài & xem lời giải" }),
  ).toBeNull();
});
it("does not call quiz generation when sensitive preflight fails", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/ai/check-sensitive")
      throw new Error("Chưa kiểm tra được dữ liệu");
    return empty;
  });
  mount(<QuizView {...quizProps} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Tạo quiz từ bài đang đọc" }),
  );
  await screen.findByRole("alert");
  expect(
    vi.mocked(api).mock.calls.some(([path]) => path === "/quiz/generate"),
  ).toBe(false);
});
it("requires a separate explicit override for a sensitive quiz source", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/ai/check-sensitive"
      ? {
          data: { blocked_by_policy: true, redacted_preview: "[Ẩn thông tin]" },
        }
      : path === "/quiz/generate"
        ? { data: { quiz_id: "quiz-a", questions } }
        : empty,
  );
  mount(<QuizView {...quizProps} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Tạo quiz từ bài đang đọc" }),
  );
  await screen.findByRole("dialog");
  expect(
    vi.mocked(api).mock.calls.some(([path]) => path === "/quiz/generate"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Đồng ý gửi một lần" }));
  await screen.findByRole("button", { name: "Nộp bài & xem lời giải" });
  expect(api).toHaveBeenCalledWith(
    "/quiz/generate",
    expect.objectContaining({
      json: expect.objectContaining({ bypass_protection: true }),
    }),
  );
});
it("keeps a late quiz result with its source tab", async () => {
  let complete!: (value: unknown) => void;
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/quiz/generate"
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : path === "/ai/check-sensitive"
        ? { data: { blocked_by_policy: false } }
        : empty,
  );
  const view = mount(<QuizView {...quizProps} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Tạo quiz từ bài đang đọc" }),
  );
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  view.rerender(
    <QuizView
      {...quizProps}
      workspaceKey="tab-b:normal"
      page={{ ...source, url: "https://example.com/b", title: "Bài đọc B" }}
    />,
  );
  await act(async () => complete({ data: { quiz_id: "quiz-a", questions } }));
  expect(screen.queryByText("Câu hỏi 1?")).toBeNull();
  view.rerender(<QuizView {...quizProps} />);
  expect(await screen.findByText("Câu hỏi 1?")).toBeTruthy();
});
it("pins a highlight save to the selected text and URL even if the active tab changes", async () => {
  const props = {
    initialTab: "highlights" as const,
    pageUrl: source.url,
    selection: "Đoạn được chọn ở A",
    privateMode: false,
    busy: false,
    onResume: vi.fn(),
  };
  const view = mount(<LibraryView {...props} />);
  await screen.findByRole("dialog");
  view.rerender(
    <LibraryView
      {...props}
      pageUrl="https://example.com/b"
      selection="Một đoạn khác ở B"
    />,
  );
  fireEvent.change(screen.getByLabelText("Ghi chú của bạn"), {
    target: { value: "Ý chính" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/reading/highlights",
      expect.objectContaining({
        method: "POST",
        json: {
          page_url: source.url,
          highlighted_text: "Đoạn được chọn ở A",
          user_note: "Ý chính",
          color: "yellow",
        },
      }),
    ),
  );
});
it("keeps the highlight editor and draft open when the backend rejects the save", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/reading/highlights")
      throw new Error("Không lưu được ghi chú");
    return empty;
  });
  mount(
    <LibraryView
      initialTab="highlights"
      pageUrl={source.url}
      selection="Nội dung cần nhớ"
      privateMode
      busy={false}
      onResume={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText("Ghi chú của bạn"), {
    target: { value: "Đừng làm mất bản nháp" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
  await waitFor(() =>
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0),
  );
  expect(
    (screen.getByLabelText("Ghi chú của bạn") as HTMLTextAreaElement).value,
  ).toBe("Đừng làm mất bản nháp");
  expect(screen.getByRole("dialog")).toBeTruthy();
});
it("sends a feedback rating with the persisted assistant message ID", async () => {
  mount(<Feedback messageId="assistant-a" />);
  fireEvent.click(screen.getByRole("button", { name: "Phản hồi hữu ích" }));
  await screen.findByText("Đã ghi nhận");
  expect(api).toHaveBeenCalledWith(
    "/ai/feedback",
    expect.objectContaining({
      method: "POST",
      json: { message_id: "assistant-a", rating: "helpful" },
    }),
  );
});
it("version-checks note edits and retains the draft on a sync conflict", async () => {
  const record = {
    id: "saved-note",
    page_url: source.url,
    highlighted_text: "Một ý đã lưu",
    user_note: "Bản cũ",
    color: "blue",
    version: 5,
    created_at: "2026-12-05T00:00:00Z",
    updated_at: "2026-12-05T00:00:00Z",
  };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/reading/highlights?"))
      return { data: { ...empty.data, items: [record], total: 1 } };
    if (path === "/sync/push")
      throw new ApiError(409, {
        code: "SYNC_CONFLICT",
        detail: "Record changed elsewhere",
        server_record: { ...record, version: 6 },
      });
    return empty;
  });
  mount(
    <LibraryView
      initialTab="highlights"
      pageUrl={source.url}
      privateMode={false}
      busy={false}
      onResume={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Sửa ghi chú" }));
  fireEvent.change(screen.getByLabelText("Ghi chú của bạn"), {
    target: { value: "Bản nháp mới" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
  await screen.findByRole("button", { name: "Đóng & tải bản mới" });
  expect(
    (screen.getByLabelText("Ghi chú của bạn") as HTMLTextAreaElement).value,
  ).toBe("Bản nháp mới");
  expect(api).toHaveBeenCalledWith(
    "/sync/push",
    expect.objectContaining({
      method: "POST",
      json: {
        mutations: [
          {
            entity_type: "highlight",
            entity_id: "saved-note",
            base_version: 5,
            action: "update",
            payload: { user_note: "Bản nháp mới", color: "blue" },
          },
        ],
      },
    }),
  );
});
