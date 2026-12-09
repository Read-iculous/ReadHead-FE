/**
 * `/settings` (§4.3, FE-38) — the biggest sub-page. BYOK vault lives in
 * `ByokSection`, the privacy groups + Privacy Center in `PrivacySections`;
 * this shell owns the presentation/persona/explanation/dwell/gaze/auto-quiz/
 * re-render groups, the read-only permission summary (interactive checkboxes
 * are FE-39) and the settings WRITE plumbing:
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
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { Switch } from "@/shared/components/ui/switch";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import type { Settings, SettingsPatch } from "@/shared/types/settings";
import { fetchMySettings, patchMySettings } from "@/web/services/webPortalService";
import { ByokSection } from "./ByokSection";
import {
  BlacklistSection,
  DataProtectionSection,
  PersonalizationSection,
  PrivacyCenterSection,
  PrivacyModeSection,
  type SettingsWriter,
} from "./PrivacySections";

const PERSONAS: Array<{ value: Settings["persona"]; label: string; hint: string }> = [
  { value: "general", label: "Chung", hint: "Cân bằng cho mọi loại nội dung" },
  { value: "student", label: "Học sinh / sinh viên", hint: "Giải thích theo hướng học tập" },
  { value: "researcher", label: "Nghiên cứu", hint: "Chính xác, giàu ngữ cảnh kỹ thuật" },
  { value: "accessibility", label: "Trợ năng", hint: "Câu ngắn, từ vựng đơn giản" },
  { value: "language_learner", label: "Học ngoại ngữ", hint: "Hỗ trợ dịch và giải nghĩa từ" },
];

const EXPLANATION_LEVELS: Array<{ value: Settings["explanation_level"]; label: string }> = [
  { value: "simple", label: "Đơn giản (ELI5)" },
  { value: "standard", label: "Chuẩn" },
  { value: "expert", label: "Chuyên sâu" },
];

const SENSITIVITIES: Array<{ value: Settings["proactive_sensitivity"]; label: string }> = [
  { value: "low", label: "Thấp (45s)" },
  { value: "medium", label: "Trung bình (25s)" },
  { value: "high", label: "Cao (15s)" },
];

/**
 * Shared write plumbing: every group patches through here so the 409
 * SETTINGS_VERSION_CONFLICT resolve dialog is consistent across the page.
 */
function useSettingsWriter(): SettingsWriter & {
  conflict: string | null;
  clearConflict: () => void;
  retryConflict: () => void;
} {
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState<string | null>(null);
  // The last intended change, kept so the 409 dialog can re-apply it on the
  // fresh server version without the user re-filling any control.
  const lastIntent = useRef<{ patch: Partial<Settings>; label?: string } | null>(null);
  const mutation = useMutation({
    mutationFn: async (vars: { patch: Partial<Settings>; label?: string }) => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      if (!current) throw new ApiError(401, { code: "UNAUTHORIZED", detail: "Phiên hết hạn." });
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
        setConflict(vars.label ?? "thay đổi này");
        return;
      }
      toast({ title: "Không lưu được cài đặt", variant: "destructive" });
    },
  });
  const retry = useMutation({
    mutationFn: async () => {
      const current = queryClient.getQueryData<Settings>(["web", "settings"]);
      const intent = lastIntent.current;
      if (!current || !intent) throw new ApiError(409, { code: "SETTINGS_VERSION_CONFLICT", detail: "Cài đặt đã đổi." });
      return patchMySettings({ ...intent.patch, version: current.version } as SettingsPatch);
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(["web", "settings"], settings);
      lastIntent.current = null;
      setConflict(null);
    },
    onError: () => toast({ title: "Vẫn không lưu được — hãy thử lại sau", variant: "destructive" }),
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

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t py-3 first:border-t-0 first:pt-0">
      <div>
        <p className="text-sm font-medium">{title}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsPage(): ReactNode {
  const settingsQuery = useQuery({ queryKey: ["web", "settings"], queryFn: fetchMySettings });
  const writer = useSettingsWriter();
  const [confirmGaze, setConfirmGaze] = useState(false);

  // Hydration gate — skeleton until the settings resolve (never flash defaults).
  if (settingsQuery.isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (settingsQuery.isError || !settingsQuery.data) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <ErrorBanner
          title="Không tải được cài đặt"
          description="Kiểm tra kết nối rồi thử lại."
          onDismiss={() => void settingsQuery.refetch()}
        />
      </div>
    );
  }

  const settings = settingsQuery.data;
  const profile = settings.accessibility_profile;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6" data-rh-settings>
      <header>
        <h1 className="text-2xl font-bold">Cài đặt người dùng</h1>
        <p className="text-sm text-muted-foreground">
          Cài đặt đồng bộ qua tài khoản ReadHead tới mọi thiết bị đang chạy extension.
        </p>
      </header>

      <ByokSection />

      <Section title="Kiểu trình bày extension">
        <Row title="Bề mặt chat mặc định" hint="Bong bóng chat nổi trên trang, hoặc Side Panel của Chrome.">
          <select
            aria-label="Kiểu trình bày"
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.presentation_mode ?? "bubble"}
            disabled={writer.pending}
            onChange={(e) => writer.patch({ presentation_mode: e.target.value as Settings["presentation_mode"] }, "Kiểu trình bày")}
          >
            <option value="bubble">Bong bóng chat</option>
            <option value="side_panel">Side panel</option>
          </select>
        </Row>
      </Section>

      <Section title="AI & hỗ trợ">
        <Row title="Persona" hint={PERSONAS.find((p) => p.value === settings.persona)?.hint}>
          <select
            aria-label="Persona"
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.persona}
            disabled={writer.pending}
            onChange={(e) => writer.patch({ persona: e.target.value as Settings["persona"] }, "Persona")}
          >
            {PERSONAS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Mức giải thích" hint="Độc lập với persona — chọn độ sâu của câu trả lời.">
          <select
            aria-label="Mức giải thích"
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.explanation_level}
            disabled={writer.pending}
            onChange={(e) =>
              writer.patch({ explanation_level: e.target.value as Settings["explanation_level"] }, "Mức giải thích")
            }
          >
            {EXPLANATION_LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Tự tạo quiz khi đọc" hint="Tự động tạo quiz theo nội dung + thời gian đọc (mặc định TẮT).">
          <Switch
            aria-label="Tự tạo quiz khi đọc"
            checked={settings.auto_quiz_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) => writer.patch({ auto_quiz_enabled: next }, "Auto quiz")}
          />
        </Row>
      </Section>

      <Section title="Hỗ trợ chủ động & theo dõi đọc">
        <Row title="Theo dõi thời gian đọc (dwell)" hint="Đo thời gian đọc thực tế để tính thống kê và gợi ý.">
          <Switch
            aria-label="Theo dõi thời gian đọc"
            checked={settings.dwell_tracking_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) => writer.patch({ dwell_tracking_enabled: next }, "Dwell")}
          />
        </Row>
        <Row title="Gợi ý chủ động" hint="ReadHead chủ động đề xuất hành động khi phát hiện khó hiểu.">
          <Switch
            aria-label="Gợi ý chủ động"
            checked={settings.proactive_assistance_enabled}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ proactive_assistance_enabled: next }, "Gợi ý chủ động")
            }
          />
        </Row>
        <Row title="Độ nhạy gợi ý" hint="Ngưỡng thời gian đọc trước khi gợi ý.">
          <select
            aria-label="Độ nhạy gợi ý"
            className="w-44 rounded-md border bg-background p-2 text-sm"
            value={settings.proactive_sensitivity}
            disabled={writer.pending}
            onChange={(e) =>
              writer.patch(
                { proactive_sensitivity: e.target.value as Settings["proactive_sensitivity"] },
                "Độ nhạy gợi ý",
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
          title="Gaze tracking (webcam)"
          hint="Chạy hoàn toàn local — không lưu ảnh, tắt được mọi lúc. Bật lần đầu cần đồng ý sử dụng camera."
        >
          <Switch
            aria-label="Gaze tracking (webcam)"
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

      <Section title="Re-render trang (thử nghiệm)">
        <p className="text-xs text-muted-foreground">
          Kết xuất lại trang để dễ đọc hơn (font + giãn dòng + tương phản). Tính năng thử nghiệm — đang chờ kết quả
          spike kỹ thuật (FE-40).
        </p>
        <Row title="Font OpenDyslexic">
          <Switch
            aria-label="Font OpenDyslexic"
            checked={profile.dyslexia_font}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ accessibility_profile: { ...profile, dyslexia_font: next } }, "OpenDyslexic")
            }
          />
        </Row>
        <Row title="Bionic reading">
          <Switch
            aria-label="Bionic reading"
            checked={profile.bionic_reading}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ accessibility_profile: { ...profile, bionic_reading: next } }, "Bionic reading")
            }
          />
        </Row>
        <Row title="Tương phản cao">
          <Switch
            aria-label="Tương phản cao"
            checked={profile.high_contrast}
            disabled={writer.pending}
            onCheckedChange={(next) =>
              writer.patch({ accessibility_profile: { ...profile, high_contrast: next } }, "Tương phản")
            }
          />
        </Row>
        <Row title="Cỡ chữ (+/-)" hint="Điều chỉnh từ -8 đến +24 px so với mặc định.">
          <input
            type="number"
            aria-label="Điều chỉnh cỡ chữ"
            className="w-24 rounded-md border bg-background p-2 text-sm"
            min={-8}
            max={24}
            value={profile.font_size_delta}
            disabled={writer.pending}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (!Number.isInteger(next) || next < -8 || next > 24) return;
              writer.patch({ accessibility_profile: { ...profile, font_size_delta: next } }, "Cỡ chữ");
            }}
          />
        </Row>
        <Row title="Giãn dòng" hint="Hệ số giãn dòng 1–3.">
          <select
            aria-label="Giãn dòng"
            className="w-24 rounded-md border bg-background p-2 text-sm"
            value={profile.line_spacing}
            disabled={writer.pending}
            onChange={(e) =>
              writer.patch(
                { accessibility_profile: { ...profile, line_spacing: Number(e.target.value) } },
                "Giãn dòng",
              )
            }
          >
            <option value={1}>1×</option>
            <option value={1.5}>1.5×</option>
            <option value={2}>2×</option>
            <option value={3}>3×</option>
          </select>
        </Row>
      </Section>

      {/* Read-only permission summary — the interactive checkbox group is FE-39. */}
      <Section title="Quyền truy cập">
        <p className="text-xs text-muted-foreground">
          Trạng thái hiện tại (đổi từng quyền tại setting tương ứng — bảng điều khiển tổng hợp sẽ có ở bước tiếp theo).
        </p>
        <ul className="mt-2 space-y-1 text-sm" data-rh-permissions>
          <li>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked disabled aria-label="Đọc nội dung trang" /> Đọc nội dung trang (bắt buộc
              khi extension bật)
            </label>
          </li>
          <li>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.dwell_tracking_enabled}
                disabled
                aria-label="Thời gian đọc / lịch sử"
              />{" "}
              Thời gian đọc / lịch sử —{" "}
              <Link to="/settings" className="text-primary underline">
                dwell
              </Link>
            </label>
          </li>
          <li>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={settings.gaze_assist_enabled} disabled aria-label="Camera gaze" /> Camera
              gaze
            </label>
          </li>
          <li>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.personalization_consent}
                disabled
                aria-label="Cá nhân hóa"
              />{" "}
              Cá nhân hóa
            </label>
          </li>
        </ul>
      </Section>

      <PrivacyModeSection settings={settings} writer={writer} />
      <BlacklistSection settings={settings} writer={writer} />
      <DataProtectionSection settings={settings} writer={writer} />
      <PersonalizationSection settings={settings} writer={writer} />
      <PrivacyCenterSection />

      {/* 409 SETTINGS_VERSION_CONFLICT resolve dialog */}
      <Dialog open={writer.conflict !== null} onOpenChange={(open) => !open && writer.clearConflict()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cài đặt đã đổi từ thiết bị khác</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Bản ghi cài đặt trên server mới hơn bản bạn đang xem (đang cập nhật: {writer.conflict}). Bạn muốn dùng bản
            mới nhất từ server, hay áp dụng lại thay đổi vừa chọn?
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={writer.clearConflict}>
              Dùng bản trên server
            </Button>
            <Button onClick={() => writer.retryConflict()}>Áp dụng lại thay đổi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Gaze first-enable consent card */}
      <Dialog open={confirmGaze} onOpenChange={setConfirmGaze}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bật gaze tracking?</DialogTitle>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Xử lý hoàn toàn local trên máy bạn — không lưu ảnh, không upload video.</li>
            <li>Cần cấp quyền camera; có hướng dẫn calibration 13 điểm sau khi bật.</li>
            <li>Tắt được mọi lúc từ chính trang này.</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmGaze(false)}>
              Để sau
            </Button>
            <Button
              onClick={() => {
                setConfirmGaze(false);
                writer.patch({ gaze_assist_enabled: true }, "Gaze");
              }}
            >
              Đồng ý & bật
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
