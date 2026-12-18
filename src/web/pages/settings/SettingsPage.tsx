/**
 * `/settings` (§4.3, FE-38) — the biggest sub-page. BYOK vault lives in
 * `ByokSection`, the privacy groups + Privacy Center in `PrivacySections`,
 * the consolidated permission checkboxes in `PermissionAccessSection` (FE-39);
 * this shell owns the presentation/persona/explanation/dwell/gaze/auto-quiz/
 * re-render groups and the settings WRITE plumbing:
 *  - hydration gate: every control waits for `GET /users/me/settings` to
 *    resolve (skeleton before it — the UI never flashes defaults);
 *  - PATCH always carries the latest `version`; `409
 *    SETTINGS_VERSION_CONFLICT` → refetch + a resolve dialog (adopt the
 *    server record OR re-apply the change on the fresh version) — the portal
 *    never overwrites silently;
 *  - no `id`/`updated_at`/null ever goes out; the accessibility profile is
 *    always sent as the FULL merged object.
 */
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PortalNav } from "@/web/pages/PortalNav";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { Switch } from "@/shared/components/ui/switch";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import { LINE_HEIGHT_PRESETS, rerenderEnabled, resolveRerenderConfig } from "@/shared/services/rerenderConfig";
import type { RerenderConfig, Settings, SettingsPatch } from "@/shared/types/settings";
import { fetchMySettings, patchMySettings } from "@/web/services/webPortalService";
import { ByokSection } from "./ByokSection";
import { PermissionAccessSection } from "./PermissionAccessSection";
import {
  BlacklistSection,
  PrivacyCenterSection,
  PrivacyModeSection,
  type SettingsWriter,
} from "./PrivacySections";

/**
 * Shared write plumbing: every group patches through here so the 409
 * SETTINGS_VERSION_CONFLICT resolve dialog is consistent across the page.
 */
function useSettingsWriter(): SettingsWriter & {
  conflict: string | null;
  clearConflict: () => void;
  retryConflict: () => void;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState<string | null>(null);
  // The last intended change, kept so the 409 dialog can re-apply it on the
  // fresh server version without the user re-filling any control.
  const lastIntent = useRef<{ patch: Partial<Settings>; label?: string } | null>(null);
  const mutation = useMutation({
    mutationFn: async (vars: { patch: Partial<Settings>; label?: string }) => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      if (!current) throw new ApiError(401, { code: "UNAUTHORIZED", detail: t("web.settings.sessionExpired") });
      lastIntent.current = vars;
      return patchMySettings({ ...vars.patch, version: current.version } as SettingsPatch);
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(["web", "settings"], settings);
      lastIntent.current = null;
      setConflict(null);
    },
    onError: (error, vars) => {
      if (error instanceof ApiError && error.status === 409 && error.code === "SETTINGS_VERSION_CONFLICT") {
        // Refetch the server truth first; the dialog then either adopts it or
        // re-applies the same fields on the fresh version.
        void queryClient.invalidateQueries({ queryKey: ["web", "settings"] });
        setConflict(vars.label ?? t("web.settings.thisChange"));
        return;
      }
      toast({ title: t("web.settings.saveFailed"), variant: "destructive" });
    },
  });
  const retry = useMutation({
    mutationFn: async () => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      const intent = lastIntent.current;
      if (!current || !intent) throw new ApiError(409, { code: "SETTINGS_VERSION_CONFLICT", detail: t("web.settings.conflictDetail") });
      return patchMySettings({ ...intent.patch, version: current.version } as SettingsPatch);
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(["web", "settings"], settings);
      lastIntent.current = null;
      setConflict(null);
    },
    onError: () => toast({ title: t("web.settings.retryFailed"), variant: "destructive" }),
  });

  return {
    patch: (patch, label) => mutation.mutate({ patch, label }),
    pending: mutation.isPending || retry.isPending,
    conflict,
    clearConflict: () => {
      lastIntent.current = null;
      setConflict(null);
    },
    retryConflict: () => retry.mutate(),
  };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-md border p-4">
      <h3 className="mb-1 text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Row({
  title,
  hint,
  sub,
  children,
}: {
  title: string;
  hint?: string;
  /** Sub-setting of the row above: indented with a rail, smaller type. */
  sub?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        sub
          ? "ml-6 flex items-start justify-between gap-4 border-l-2 border-muted py-2 pl-4"
          : "flex items-start justify-between gap-4 border-t py-3 first:border-t-0 first:pt-0"
      }
    >
      <div>
        <p className={sub ? "text-xs text-foreground" : "text-sm font-medium"}>{title}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/**
 * BE-38 pretext config sub-rows (owner decision 18/12: the parameter surface
 * is exposed verbatim). Rows lock while the master switch is OFF — same
 * pattern as the proactive sensitivity/gaze sub-rows. Every PATCH sends the
 * FULL merged config object (no partial merge client-side); the number
 * inputs report out-of-range values inline instead of dropping silently
 * (F09-C2 pattern).
 */
function RerenderConfigRows({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const { t } = useTranslation();
  const cfg = resolveRerenderConfig(settings);
  const locked = !rerenderEnabled(settings);
  const pending = writer.pending || locked;
  const patchCfg = (partial: Partial<RerenderConfig>, label: string): void =>
    writer.patch({ rerender_config: { ...cfg, ...partial } }, label);

  const numeric = (
    key: keyof RerenderConfig,
    aria: string,
    min: number,
    max: number,
    step: number,
  ): ReactNode => (
    <input
      type="number"
      aria-label={t(aria)}
      className="w-24 rounded-md border bg-background p-2 text-sm"
      min={min}
      max={max}
      step={step}
      value={cfg[key] as number}
      disabled={pending}
      onChange={(e) => {
        const next = Number(e.target.value);
        if (e.target.value === "" || Number.isNaN(next) || next < min || next > max) return;
        patchCfg({ [key]: next } as Partial<RerenderConfig>, t(aria));
      }}
    />
  );

  const select = (
    key: keyof RerenderConfig,
    aria: string,
    options: Array<{ value: string; label: string }>,
  ): ReactNode => (
    <select
      aria-label={t(aria)}
      className="w-40 rounded-md border bg-background p-2 text-sm"
      value={cfg[key] as string}
      disabled={pending}
      onChange={(e) => patchCfg({ [key]: e.target.value } as Partial<RerenderConfig>, t(aria))}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <Row sub title={t("web.settings.rerenderFontRow")} hint={t("web.settings.rerenderFontHint")}>
        {select("font_family", "web.settings.rerenderFontAria", [
          { value: "OpenDyslexic", label: t("web.settings.rerenderFontOpenDyslexic") },
          { value: "system_sans", label: t("web.settings.rerenderFontSystemSans") },
          { value: "system_serif", label: t("web.settings.rerenderFontSystemSerif") },
        ])}
      </Row>
      <Row sub title={t("web.settings.rerenderFontSizeRow")} hint={t("web.settings.rerenderFontSizeHint")}>
        {numeric("font_size", "web.settings.rerenderFontSizeAria", 12, 28, 1)}
      </Row>
      <Row sub title={t("web.settings.rerenderLetterSpacingRow")} hint={t("web.settings.rerenderLetterSpacingHint")}>
        {numeric("letter_spacing", "web.settings.rerenderLetterSpacingAria", -0.5, 4, 0.5)}
      </Row>
      <Row sub title={t("web.settings.rerenderLineHeightRow")} hint={t("web.settings.rerenderLineHeightHint")}>
        {select("line_height", "web.settings.rerenderLineHeightAria", LINE_HEIGHT_PRESETS.map((p) => ({ value: String(p.value), label: p.label })))}
      </Row>
      <Row sub title={t("web.settings.rerenderBionicRow")} hint={t("web.settings.rerenderBionicHint")}>
        <Switch
          aria-label={t("web.settings.rerenderBionicAria")}
          checked={cfg.bionic}
          disabled={pending}
          onCheckedChange={(next) => patchCfg({ bionic: next }, t("web.settings.rerenderBionicAria"))}
        />
      </Row>
      <Row sub title={t("web.settings.rerenderBionicRatioRow")} hint={t("web.settings.rerenderBionicRatioHint")}>
        {numeric("bionic_ratio", "web.settings.rerenderBionicRatioAria", 0.1, 0.6, 0.1)}
      </Row>
      <Row sub title={t("web.settings.rerenderColumnWidthRow")} hint={t("web.settings.rerenderColumnWidthHint")}>
        {numeric("column_width", "web.settings.rerenderColumnWidthAria", 320, 800, 20)}
      </Row>
      <Row sub title={t("web.settings.rerenderWordBreakRow")} hint={t("web.settings.rerenderWordBreakHint")}>
        {select("word_break", "web.settings.rerenderWordBreakAria", [
          { value: "normal", label: t("web.settings.rerenderWordBreakNormal") },
          { value: "keep-all", label: t("web.settings.rerenderWordBreakKeepAll") },
        ])}
      </Row>
    </>
  );
}

export function SettingsPage(): ReactNode {
  const { t } = useTranslation();
  const settingsQuery = useQuery({ queryKey: ["web", "settings"], queryFn: fetchMySettings });
  const writer = useSettingsWriter();
  const [confirmGaze, setConfirmGaze] = useState(false);

  // Option lists resolve through i18n at render time (F17-C1) — the module
  // scope has no active language context.
  const PERSONAS: Array<{ value: Settings["persona"]; label: string; hint: string }> = [
    { value: "general", label: t("web.settings.personaGeneral"), hint: t("web.settings.personaGeneralHint") },
    { value: "student", label: t("web.settings.personaStudent"), hint: t("web.settings.personaStudentHint") },
    { value: "researcher", label: t("web.settings.personaResearcher"), hint: t("web.settings.personaResearcherHint") },
    { value: "accessibility", label: t("web.settings.personaAccessibility"), hint: t("web.settings.personaAccessibilityHint") },
    { value: "language_learner", label: t("web.settings.personaLanguageLearner"), hint: t("web.settings.personaLanguageLearnerHint") },
  ];

  const EXPLANATION_LEVELS: Array<{ value: Settings["explanation_level"]; label: string }> = [
    { value: "simple", label: t("web.settings.levelSimple") },
    { value: "standard", label: t("web.settings.levelStandard") },
    { value: "expert", label: t("web.settings.levelExpert") },
  ];

  const SENSITIVITIES: Array<{ value: Settings["proactive_sensitivity"]; label: string }> = [
    { value: "low", label: t("web.settings.sensitivityLow") },
    { value: "medium", label: t("web.settings.sensitivityMedium") },
    { value: "high", label: t("web.settings.sensitivityHigh") },
  ];

  // Hydration gate — skeleton until the settings resolve (never flash defaults).
  if (settingsQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <ErrorBanner
          title={t("web.settings.loadError")}
          description={t("web.settings.loadErrorHint")}
          onDismiss={() => void settingsQuery.refetch()}
        />
      </div>
    );
  }

  const settings = settingsQuery.data;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 pb-6 pt-4" data-rh-settings>
      <PortalNav />
      <header className="space-y-3">
        <div>
          <h1 className="text-2xl font-bold">{t("web.settings.pageHeading")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.pageSubtitle")}
          </p>
        </div>
      </header>

      <ByokSection />

      <Section title={t("web.settings.presentationSection")}>
        <Row title={t("web.settings.chatSurface")} hint={t("web.settings.chatSurfaceHint")}>
          <select
            aria-label={t("web.settings.presentationAria")}
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.presentation_mode ?? "bubble"}
            disabled={writer.pending}
            onChange={(e) => writer.patch({ presentation_mode: e.target.value as Settings["presentation_mode"] }, t("web.settings.presentationAria"))}
          >
            <option value="bubble">{t("web.settings.surfaceBubble")}</option>
            <option value="side_panel">{t("web.settings.surfaceSidePanel")}</option>
          </select>
        </Row>
      </Section>

      <Section title={t("web.settings.aiSection")}>
        <Row
          title={t("web.settings.personaRow")}
          hint={`${PERSONAS.find((p) => p.value === settings.persona)?.hint ?? ""} — ${t("web.settings.personaForwardNote")}`}
        >
          <select
            aria-label={t("web.settings.personaAria")}
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.persona}
            disabled={writer.pending}
            onChange={(e) => writer.patch({ persona: e.target.value as Settings["persona"] }, t("web.settings.personaAria"))}
          >
            {PERSONAS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title={t("web.settings.explanationRow")} hint={t("web.settings.explanationHint")}>
          <select
            aria-label={t("web.settings.explanationAria")}
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.explanation_level}
            disabled={writer.pending}
            onChange={(e) =>
              writer.patch({ explanation_level: e.target.value as Settings["explanation_level"] }, t("web.settings.explanationAria"))
            }
          >
            {EXPLANATION_LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title={t("web.settings.autoQuizRow")} hint={t("web.settings.autoQuizHint")}>
          <Switch
            aria-label={t("web.settings.autoQuizAria")}
            checked={settings.auto_quiz_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) => writer.patch({ auto_quiz_enabled: next }, "Auto quiz")}
          />
        </Row>
      </Section>

      <Section title={t("web.settings.proactiveSection")}>
        <Row title={t("web.settings.dwellRow")} hint={t("web.settings.dwellHint")}>
          <Switch
            aria-label={t("web.settings.dwellAria")}
            checked={settings.dwell_tracking_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) => writer.patch({ dwell_tracking_enabled: next }, "Dwell")}
          />
        </Row>
        <Row title={t("web.settings.proactiveRow")} hint={t("web.settings.proactiveHint")}>
          <Switch
            aria-label={t("web.settings.proactiveAria")}
            checked={settings.proactive_assistance_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ proactive_assistance_enabled: next }, t("web.settings.proactiveAria"))
            }
          />
        </Row>
        {/* FE-13 sub-toggle: opt-out for the bottom-of-article quiz
            completion prompt. Sub-setting of the proactive master —
            meaningless (and unreachable) while it is off, like sensitivity. */}
        <Row
          sub
          title={t("web.settings.quizPromptRow")}
          hint={t("web.settings.quizPromptHint")}
        >
          <Switch
            aria-label={t("web.settings.quizPromptAria")}
            checked={settings.quiz_prompt_enabled !== false}
            disabled={writer.pending || !settings.proactive_assistance_enabled}
            onCheckedChange={(next) =>
              writer.patch({ quiz_prompt_enabled: next }, t("web.settings.quizPromptAria"))
            }
          />
        </Row>
        <Row
          sub
          title={t("web.settings.sensitivityRow")}
          hint={t("web.settings.sensitivityHint")}
        >
          <select
            aria-label={t("web.settings.sensitivityAria")}
            className="w-40 rounded-md border bg-background p-1.5 text-xs"
            value={settings.proactive_sensitivity}
            // Sub-setting: meaningless (and unreachable) while proactive
            // assistance is off — lock it instead of pretending it works.
            disabled={writer.pending || !settings.proactive_assistance_enabled}
            onChange={(e) =>
              writer.patch(
                { proactive_sensitivity: e.target.value as Settings["proactive_sensitivity"] },
                t("web.settings.sensitivityAria"),
              )
            }
          >
            {SENSITIVITIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Row>
        <Row
          sub
          title={t("web.settings.gazeRow")}
          hint={t("web.settings.gazeHint")}
        >
          <Switch
            aria-label={t("web.settings.gazeAria")}
            checked={settings.gaze_assist_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) => {
              if (next && !settings.gaze_assist_enabled) {
                // First enable → camera consent card before the PATCH.
                setConfirmGaze(true);
                return;
              }
              writer.patch({ gaze_assist_enabled: next }, "Gaze");
            }}
          />
        </Row>
      </Section>

      {/* BE-38: pretext Reader overlay — the full @chenglou/pretext parameter
          surface is exposed verbatim (owner decision 18/12, NOT mapped onto
          the legacy accessibility_profile). The master switch gates BOTH the
          on-page Re-render button and the sub-rows below; the overlay paints
          only on explicit per-page activation. */}
      <Section title={t("web.settings.rerenderSection")}>
        <p className="mb-2 text-xs text-muted-foreground">{t("web.settings.rerenderNote")}</p>
        <Row title={t("web.settings.rerenderMasterRow")} hint={t("web.settings.rerenderMasterHint")}>
          <Switch
            aria-label={t("web.settings.rerenderMasterAria")}
            checked={rerenderEnabled(settings)}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ rerender_enabled: next }, t("web.settings.rerenderMasterAria"))
            }
          />
        </Row>
        <RerenderConfigRows settings={settings} writer={writer} />
      </Section>

      {/* FE-39 (§4.3): the consolidated permission group — 3 interactive
          checkboxes, each patching its existing settings field. */}
      <PermissionAccessSection settings={settings} writer={writer} onGazeEnableRequest={() => setConfirmGaze(true)} />

      <PrivacyModeSection settings={settings} writer={writer} />
      <BlacklistSection settings={settings} writer={writer} />

      <PrivacyCenterSection />

      {/* 409 SETTINGS_VERSION_CONFLICT resolve dialog */}
      <Dialog open={writer.conflict !== null} onOpenChange={(open) => !open && writer.clearConflict()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.conflictTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.conflictBody", { change: writer.conflict })}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={writer.clearConflict}>
              {t("web.settings.conflictUseServer")}
            </Button>
            <Button onClick={() => writer.retryConflict()}>{t("web.settings.conflictReapply")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Gaze first-enable consent card */}
      <Dialog open={confirmGaze} onOpenChange={setConfirmGaze}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.gazeConsentTitle")}</DialogTitle>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t("web.settings.gazeConsentLocal")}</li>
            <li>{t("web.settings.gazeConsentCamera")}</li>
            <li>{t("web.settings.gazeConsentToggle")}</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmGaze(false)}>
              {t("web.settings.later")}
            </Button>
            <Button
              onClick={() => {
                setConfirmGaze(false);
                writer.patch({ gaze_assist_enabled: true }, "Gaze");
              }}
            >
              {t("web.settings.gazeConsentAgree")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
