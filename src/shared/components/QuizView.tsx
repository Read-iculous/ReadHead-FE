import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Check,
  CheckCircle2,
  GraduationCap,
  Plus,
  Shield,
  XCircle,
} from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { hasSensitiveText } from "@/shared/services/readingPolicy";
import { useResource, useRefreshResources } from "@/shared/hooks/useResource";
import type { Envelope, SensitiveResult } from "@/shared/types/api";
import type {
  PageData,
  QuizDetail,
  QuizQuestion,
  QuizResult,
  QuizSummary,
} from "@/shared/types/api/library";
import type { PageContent } from "@/shared/types/messages";
import { Button } from "./ui/button";
import { ConfirmDialog } from "./ui/dialog";
import { ErrorNotice } from "./ErrorNotice";
import {
  dateLabel,
  EmptyState,
  LoadingState,
  Pagination,
  SourceLink,
} from "./FeatureUI";
import { emptyFilters, filterParams, ListFilters } from "./ListFilters";

interface QuizDraft {
  id: string;
  questions: QuizQuestion[];
  answers: Record<string, number>;
  result?: QuizResult;
  privateMode: boolean;
  title: string;
}
interface QuizViewProps {
  workspaceKey: string | null;
  page?: PageContent;
  privateMode: boolean;
  enabled: boolean;
  canGenerate: boolean;
  onRead: () => void;
  loading: boolean;
}
export function QuizView({
  workspaceKey,
  page,
  privateMode,
  enabled,
  canGenerate,
  onRead,
  loading,
}: QuizViewProps) {
  const [drafts, setDrafts] = useState<Record<string, QuizDraft>>({});
  const [historyPage, setHistoryPage] = useState(1);
  const [status, setStatus] = useState("all");
  const [filters, setFilters] = useState(emptyFilters);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{
    key: string;
    page: PageContent;
    preview: string;
  } | null>(null);
  const [newQuiz, setNewQuiz] = useState(false);
  const refresh = useRefreshResources();
  const draft = workspaceKey ? drafts[workspaceKey] : undefined;
  const history = useResource<PageData<QuizSummary>>(
    `/quiz?page=${historyPage}&page_size=8&status=${status}${filterParams(filters)}`,
    enabled,
  );
  const detail = useResource<QuizDetail>(
    `/quiz/${detailId}`,
    Boolean(detailId) && enabled,
  );
  const generate = useMutation({
    mutationFn: async ({
      key,
      source,
      bypass = false,
    }: {
      key: string;
      source: PageContent;
      bypass?: boolean;
    }) => {
      if (!bypass) {
        if (hasSensitiveText(source.text)) {
          setBlocked({
            key,
            page: source,
            preview:
              "[Đã ẩn nội dung] Bài đọc có thể chứa thông tin xác thực hoặc số thẻ.",
          });
          return null;
        }
        const check = await api<Envelope<SensitiveResult>>(
          "/ai/check-sensitive",
          { method: "POST", json: { text: source.text } },
        );
        if (check.data.blocked_by_policy) {
          setBlocked({
            key,
            page: source,
            preview: check.data.redacted_preview,
          });
          return null;
        }
      }
      const result = await api<
        Envelope<{ quiz_id: string; questions: QuizQuestion[] }>
      >("/quiz/generate", {
        method: "POST",
        json: {
          page_url: source.url,
          page_text: source.text,
          page_title: source.title,
          ...(bypass ? { bypass_protection: true } : {}),
        },
      });
      return {
        key,
        quiz: {
          id: result.data.quiz_id,
          questions: result.data.questions,
          answers: {},
          privateMode,
          title: source.title,
        } satisfies QuizDraft,
      };
    },
    onSuccess: (value) => {
      if (value) {
        setDrafts((current) => ({ ...current, [value.key]: value.quiz }));
        void refresh();
      }
    },
  });
  const submit = useMutation({
    mutationFn: async ({ key, quiz }: { key: string; quiz: QuizDraft }) => ({
      key,
      id: quiz.id,
      result: (
        await api<Envelope<QuizResult>>(`/quiz/${quiz.id}/submit`, {
          method: "POST",
          json: { answers: quiz.answers },
        })
      ).data,
    }),
    onSuccess: ({ key, id, result }) => {
      setDrafts((current) =>
        current[key]?.id === id
          ? { ...current, [key]: { ...current[key], result } }
          : current,
      );
      void refresh();
    },
  });
  const readySource = Boolean(
    page && page.text.trim().split(/\s+/).length >= 20,
  );
  const start = () => {
    if (page && workspaceKey)
      generate.mutate({ key: workspaceKey, source: page });
  };
  const reviewed = draft?.result?.review;
  return (
    <main className="feature-page" hidden={!enabled}>
      <div className="feature-heading">
        <p className="eyebrow">ĐỌC · NHỚ · HIỂU</p>
        <h1>Thử sức một chút?</h1>
        <p>Vài câu hỏi ngắn để nhìn lại điều bạn vừa đọc.</p>
      </div>
      <ErrorNotice error={generate.error || submit.error} />
      {generate.isPending ? (
        <div className="quiz-generating">
          <GraduationCap size={35} />
          <LoadingState label="Đang soạn câu hỏi từ bài đọc…" />
          <p className="helper">Bạn có thể chuyển sang Đọc trong lúc chờ.</p>
        </div>
      ) : !draft ? (
        <section className="quiz-intro">
          <span className="hero-mini">
            <GraduationCap size={32} strokeWidth={1.5} />
          </span>
          <h2>Hiểu sâu hơn, từng câu hỏi</h2>
          <p>
            3–5 câu hỏi dựa trên bài viết. Chọn đủ đáp án trước khi nộp; mỗi bài
            có một lượt làm.
          </p>
          {page ? (
            <div className="quiz-source">
              <span className="eyebrow">NGUỒN CÂU HỎI</span>
              <strong>{page.title}</strong>
            </div>
          ) : null}
          <Button
            className="w-full"
            disabled={
              loading || (Boolean(page) && (!canGenerate || !readySource))
            }
            onClick={page ? start : onRead}
          >
            {page ? "Tạo quiz từ bài đang đọc" : "Đọc nội dung trang trước"}
          </Button>
          {page && !readySource && (
            <p className="helper">Cần ít nhất 20 từ để tạo quiz có ý nghĩa.</p>
          )}
          {privateMode && (
            <p className="helper flex gap-1 mt-3">
              <Shield size={13} />
              Quiz riêng tư chỉ có hiệu lực trong 30 phút và không vào lịch sử.
            </p>
          )}
        </section>
      ) : (
        <section className="quiz-active" aria-label="Bài quiz hiện tại">
          <div className="quiz-active-heading">
            <span className="eyebrow">
              {draft.privateMode ? "BÀI LÀM RIÊNG TƯ" : "BÀI LUYỆN ĐỌC"}
            </span>
            <Button
              variant="ghost"
              size="small"
              disabled={submit.isPending}
              onClick={() => setNewQuiz(true)}
            >
              <Plus size={13} />
              Bài mới
            </Button>
          </div>
          <h2>{draft.title}</h2>
          {draft.result ? (
            <div className="quiz-score" role="status">
              <CheckCircle2 size={28} />
              <strong>
                {draft.result.score}
                <span>/{draft.result.total}</span>
              </strong>
              <p>
                {draft.result.score === draft.result.total
                  ? "Bạn nắm bài rất tốt!"
                  : "Đã hoàn thành. Cùng xem lại lời giải nhé."}
              </p>
            </div>
          ) : (
            <div className="quiz-progress">
              <span>
                {Object.keys(draft.answers).length}/{draft.questions.length} câu
                đã chọn
              </span>
              <progress
                value={Object.keys(draft.answers).length}
                max={draft.questions.length}
              />
            </div>
          )}
          {draft.questions.map((question, index) => (
            <Question
              key={question.question_id}
              question={question}
              index={index}
              selected={draft.answers[String(question.question_id)]}
              review={reviewed?.find(
                (item) => item.question_id === question.question_id,
              )}
              disabled={submit.isPending}
              onSelect={(option) => {
                if (!workspaceKey) return;
                setDrafts((current) => ({
                  ...current,
                  [workspaceKey]: {
                    ...current[workspaceKey],
                    answers: {
                      ...current[workspaceKey].answers,
                      [String(question.question_id)]: option,
                    },
                  },
                }));
              }}
            />
          ))}
          {!draft.result && (
            <Button
              className="w-full"
              disabled={
                submit.isPending ||
                Object.keys(draft.answers).length !== draft.questions.length
              }
              onClick={() =>
                workspaceKey &&
                submit.mutate({ key: workspaceKey, quiz: draft })
              }
            >
              {submit.isPending ? "Đang chấm bài…" : "Nộp bài & xem lời giải"}
            </Button>
          )}
        </section>
      )}
      <div className="section-heading">
        <h2>Những lần thử trước</h2>
        <select
          aria-label="Lọc quiz"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setHistoryPage(1);
          }}
        >
          <option value="all">Tất cả</option>
          <option value="submitted">Đã hoàn thành</option>
          <option value="unsubmitted">Chưa làm xong</option>
        </select>
      </div>
      <ErrorNotice error={history.error} retry={() => void history.refetch()} />
      <ListFilters
        value={filters}
        onApply={(value) => {
          setFilters(value);
          setHistoryPage(1);
        }}
      />
      {history.isPending ? (
        <LoadingState />
      ) : history.data?.items.length === 0 ? (
        <EmptyState
          title="Bắt đầu từ bài đầu tiên"
          description="Các bài quiz đã lưu sẽ được tập hợp ở đây."
        />
      ) : (
        history.data?.items.map((item) => (
          <button
            className="quiz-history-item"
            key={item.id}
            onClick={() => setDetailId(item.id)}
          >
            <span className="item-icon">
              <GraduationCap size={18} />
            </span>
            <span>
              <strong>{item.page_title || "Bài luyện đọc"}</strong>
              <small>
                {dateLabel(item.created_at)} ·{" "}
                {item.is_submitted ? "Đã hoàn thành" : "Chưa nộp"}
              </small>
            </span>
            <b>
              {item.score === null
                ? "—"
                : `${item.score}/${item.total_questions}`}
            </b>
          </button>
        ))
      )}
      {history.data && (
        <Pagination
          page={historyPage}
          pages={history.data.total_pages}
          total={history.data.total}
          onPage={setHistoryPage}
        />
      )}
      <ConfirmDialog
        open={Boolean(detailId)}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
        title={detail.data?.page_title || "Bài luyện đọc"}
        description={
          detail.data?.is_submitted
            ? "Đáp án và giải thích từ lần nộp bài của bạn."
            : "Bạn có thể tiếp tục bài chưa nộp này."
        }
      >
        <ErrorNotice error={detail.error} />
        {detail.isPending ? (
          <LoadingState />
        ) : (
          detail.data && (
            <>
              <SourceLink url={detail.data.page_url} />
              {detail.data.is_submitted ? (
                <>
                  <p className="detail-score">
                    {detail.data.score}/{detail.data.total} câu đúng
                  </p>
                  {detail.data.questions.map((question, index) => (
                    <Question
                      key={question.question_id}
                      question={question}
                      index={index}
                      selected={question.selected_option}
                      review={
                        question.correct_option !== undefined
                          ? {
                              correct_option: question.correct_option,
                              explanation: question.explanation || "",
                              is_correct: question.is_correct || false,
                            }
                          : undefined
                      }
                      disabled
                      onSelect={() => undefined}
                    />
                  ))}
                </>
              ) : (
                <Button
                  className="w-full mt-4"
                  disabled={
                    !workspaceKey || submit.isPending || generate.isPending
                  }
                  onClick={() => {
                    if (!workspaceKey || !detail.data) return;
                    if (
                      draft &&
                      !draft.result &&
                      !window.confirm("Thay bài đang làm bằng bài này?")
                    )
                      return;
                    setDrafts((current) => ({
                      ...current,
                      [workspaceKey]: {
                        id: detail.data.id,
                        title: detail.data.page_title || "Bài luyện đọc",
                        questions: detail.data.questions,
                        answers: {},
                        privateMode: false,
                      },
                    }));
                    setDetailId(null);
                  }}
                >
                  Tiếp tục làm bài
                </Button>
              )}
            </>
          )
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={newQuiz}
        onOpenChange={setNewQuiz}
        title="Bắt đầu bài quiz mới?"
        description="Bài đang làm sẽ được thay thế. Nếu không ở chế độ riêng tư, bạn có thể tìm lại trong lịch sử."
      >
        <div className="dialog-actions">
          <Button variant="outline" onClick={() => setNewQuiz(false)}>
            Giữ bài hiện tại
          </Button>
          <Button
            disabled={!readySource || !canGenerate}
            onClick={() => {
              setNewQuiz(false);
              start();
            }}
          >
            Tạo bài mới
          </Button>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(blocked && blocked.key === workspaceKey)}
        onOpenChange={(open) => {
          if (!open) setBlocked(null);
        }}
        title="Kiểm tra trước khi tạo quiz"
        description="Bài đọc có thể chứa dữ liệu nhạy cảm. Chỉ tiếp tục nếu bạn đồng ý gửi nội dung tới nhà cung cấp AI."
      >
        <pre className="sensitive-preview">{blocked?.preview}</pre>
        <div className="dialog-actions">
          <Button variant="outline" onClick={() => setBlocked(null)}>
            Hủy
          </Button>
          <Button
            variant="destructive"
            disabled={blocked?.key !== workspaceKey}
            onClick={() => {
              const pending = blocked;
              setBlocked(null);
              if (pending && pending.key === workspaceKey)
                generate.mutate({
                  key: pending.key,
                  source: pending.page,
                  bypass: true,
                });
            }}
          >
            Đồng ý gửi một lần
          </Button>
        </div>
      </ConfirmDialog>
    </main>
  );
}
interface QuestionProps {
  question: QuizQuestion;
  index: number;
  selected?: number;
  review?: { correct_option: number; explanation: string; is_correct: boolean };
  disabled: boolean;
  onSelect: (option: number) => void;
}
export function Question({
  question,
  index,
  selected,
  review,
  disabled,
  onSelect,
}: QuestionProps) {
  const name = useId();
  return (
    <fieldset className="question-card">
      <legend>
        <span>Câu {index + 1}</span>
        {question.question_text}
      </legend>
      <div className="answer-options">
        {question.options.map((option, optionIndex) => (
          <label
            key={optionIndex}
            className={`answer-option ${review?.correct_option === optionIndex ? "answer-correct" : review && selected === optionIndex ? "answer-wrong" : ""}`}
          >
            <input
              type="radio"
              name={`question-${name}-${question.question_id}`}
              checked={selected === optionIndex}
              disabled={disabled || Boolean(review)}
              onChange={() => onSelect(optionIndex)}
            />
            <span>{option}</span>
            {review?.correct_option === optionIndex ? (
              <Check size={16} />
            ) : review && selected === optionIndex ? (
              <XCircle size={16} />
            ) : null}
          </label>
        ))}
      </div>
      {review && (
        <div className="answer-explanation">
          <strong>{review.is_correct ? "Chính xác" : "Cùng xem lại"}</strong>
          <p>{review.explanation}</p>
        </div>
      )}
    </fieldset>
  );
}
