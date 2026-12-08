/**
 * Welcome view (FE-11) — rendered for history-less tabs (AC fallback).
 * Quick-start pills prefill the composer draft (persisted per tab by the
 * tab-context store, FE-05); the composer itself that SENDS the prompt is
 * FE-12's streaming chat surface.
 */
export function WelcomeView(props: { onPick: (prompt: string) => void }) {
  const { onPick } = props;
  return (
    <div
      data-rh-welcome=""
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 14,
        padding: "48px 20px",
        textAlign: "center",
      }}
    >
      <h2 style={{ margin: 0, fontSize: 16, color: "hsl(var(--rh-foreground))" }}>
        Đọc xong muốn hỏi gì?
      </h2>
      <p style={{ margin: 0, fontSize: 13, color: "hsl(var(--rh-muted-foreground))" }}>
        Hội thoại của tab này riêng biệt — chuyển tab là đổi ngữ cảnh.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        <button type="button" data-rh-pill="summarize" style={pillStyle} onClick={() => onPick("Tóm tắt bài viết này")}>
          Tóm tắt bài viết
        </button>
        <button type="button" data-rh-pill="takeaways" style={pillStyle} onClick={() => onPick("Trích các ý chính của bài")}>
          Trích ý chính
        </button>
      </div>
    </div>
  );
}

const pillStyle: React.CSSProperties = {
  padding: "8px 14px",
  borderRadius: 999,
  border: "1px solid hsl(var(--rh-border))",
  backgroundColor: "hsl(var(--rh-card))",
  color: "hsl(var(--rh-foreground))",
  fontSize: 12,
  cursor: "pointer",
};
