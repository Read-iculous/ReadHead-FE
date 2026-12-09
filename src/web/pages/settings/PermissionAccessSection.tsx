/**
 * "Quyền truy cập" group of `/settings` (§4.3, FE-39) — the consolidated
 * permission checkboxes. Exactly FOUR boxes, each mapping to an EXISTING
 * settings field (no new permission ever):
 *  1. Read page content — always on while the extension is on: disabled.
 *  2. Reading time / history → `dwell_tracking_enabled` (PATCH).
 *  3. Camera gaze → `gaze_assist_enabled` — first enable delegates to the
 *     camera consent card (getUserMedia guidance) BEFORE any PATCH.
 *  4. Personalization → `personalization_consent` — turning OFF opens the
 *     deep-link-only revoke prompt (the portal never deletes implicitly).
 * State mirrors the hydrated settings (post-sync truth from other devices);
 * every box is disabled while a PATCH is in flight. Gaze ON + Privacy Mode
 * ON is NOT a conflict — the engine just pauses (visible note).
 */
import { useState, type ReactNode } from "react";
import type { Settings } from "@/shared/types/settings";
import { RevokeConsentDialog, type SettingsWriter } from "./PrivacySections";

export function PermissionAccessSection({
  settings,
  writer,
  onGazeEnableRequest,
}: {
  settings: Settings;
  writer: SettingsWriter;
  /** First-enable of the gaze box → camera consent card (owned by the page shell). */
  onGazeEnableRequest: () => void;
}): ReactNode {
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  // Not a conflict: Privacy Mode simply pauses the gaze engine (§4.3).
  const gazePausedByPrivacy = settings.privacy_mode_enabled && settings.gaze_assist_enabled;

  return (
    <section className="rounded-md border p-4" aria-label="Quyền truy cập" data-rh-permissions>
      <h3 className="mb-1 text-base font-semibold">Quyền truy cập</h3>
      <p className="text-xs text-muted-foreground">
        Tổng hợp 4 quyền của extension — đánh dấu/bỏ đánh dấu ghi thẳng setting tương ứng và đồng bộ qua tài khoản.
        Không có quyền nào ngoài 4 mục dưới đây.
      </p>
      <ul className="mt-3 space-y-3 text-sm">
        <li>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked
              disabled
              aria-label="Đọc nội dung trang"
              data-rh-permission-page-content=""
            />
            <span>
              <span className="font-medium">Đọc nội dung trang</span>
              <span className="block text-xs text-muted-foreground">
                Bắt buộc khi extension bật — không thể tắt riêng (tắt extension là cách duy nhất).
              </span>
            </span>
          </label>
        </li>
        <li>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.dwell_tracking_enabled}
              disabled={writer.pending}
              aria-label="Thời gian đọc / lịch sử"
              data-rh-permission-dwell=""
              onChange={(e) => writer.patch({ dwell_tracking_enabled: e.target.checked }, "Dwell")}
            />
            <span>
              <span className="font-medium">Thời gian đọc / lịch sử</span>
              <span className="block text-xs text-muted-foreground">
                Ghi thời gian đọc để tính thống kê dashboard và lịch sử (cùng setting với toggle dwell phía trên).
              </span>
            </span>
          </label>
        </li>
        <li>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.gaze_assist_enabled}
              disabled={writer.pending}
              aria-label="Camera gaze"
              data-rh-permission-gaze=""
              onChange={(e) => {
                if (e.target.checked && !settings.gaze_assist_enabled) {
                  // First enable → camera consent card before the PATCH.
                  onGazeEnableRequest();
                  return;
                }
                writer.patch({ gaze_assist_enabled: e.target.checked }, "Gaze");
              }}
            />
            <span>
              <span className="font-medium">Camera gaze</span>
              <span className="block text-xs text-muted-foreground">
                Chạy hoàn toàn local, không lưu ảnh. Bật lần đầu sẽ hỏi đồng ý sử dụng camera trước.
              </span>
            </span>
          </label>
          {gazePausedByPrivacy ? (
            <p className="mt-1 pl-6 text-xs text-muted-foreground" role="status" data-rh-gaze-paused-note="">
              Privacy Mode đang bật — engine gaze tạm dừng (không mâu thuẫn, chỉ pause cho tới khi Privacy Mode tắt).
            </p>
          ) : null}
        </li>
        <li>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.personalization_consent}
              disabled={writer.pending}
              aria-label="Cá nhân hóa"
              data-rh-permission-personalization=""
              onChange={(e) => {
                if (e.target.checked) {
                  writer.patch({ personalization_consent: true }, "Personalization");
                  return;
                }
                setConfirmRevoke(true);
              }}
            />
            <span>
              <span className="font-medium">Cá nhân hóa</span>
              <span className="block text-xs text-muted-foreground">
                Dùng hành vi đọc (không có nội dung trang) cho gợi ý chủ động. Bỏ chọn sẽ hỏi trước khi thu hồi.
              </span>
            </span>
          </label>
        </li>
      </ul>

      {/* Revoke = deep-link-only prompt (never an implicit delete). */}
      <RevokeConsentDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        onConfirm={() => {
          setConfirmRevoke(false);
          writer.patch({ personalization_consent: false }, "Personalization");
        }}
      />
    </section>
  );
}
