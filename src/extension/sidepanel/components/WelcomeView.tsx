/**
 * Welcome view (FE-11) — rendered for history-less tabs (AC fallback).
 * Quick-start pills prefill the composer draft (persisted per tab by the
 * tab-context store, FE-05); the composer itself that SENDS the prompt is
 * FE-12's streaming chat surface.
 */
import { useTranslation } from "@/shared/i18n";

export function WelcomeView(props: { onPick: (prompt: string) => void }) {
  const { onPick } = props;
  const { t } = useTranslation();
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
        {t("sidepanel.welcome.title")}
      </h2>
      <p style={{ margin: 0, fontSize: 13, color: "hsl(var(--rh-muted-foreground))" }}>
        {t("sidepanel.welcome.subtitle")}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        <button type="button" data-rh-pill="summarize" style={pillStyle} onClick={() => onPick(t("sidepanel.welcome.summarizePrompt"))}>
          {t("sidepanel.welcome.summarize")}
        </button>
        <button type="button" data-rh-pill="takeaways" style={pillStyle} onClick={() => onPick(t("sidepanel.welcome.takeawaysPrompt"))}>
          {t("sidepanel.welcome.takeaways")}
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
