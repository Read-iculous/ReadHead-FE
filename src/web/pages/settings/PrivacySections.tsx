/**
 * Privacy sections (§4.3, FE-38) — Privacy Mode (turn-off confirm + session
 * banner note), Domain Blacklist (tag input, ≤100 × ≤255, no URL///:), Data
 * Protection (preflight-modal toggle, Feature H), Personalization Consent
 * (opt-in, revoke prompts the deep-link-only dialog — the portal NEVER
 * deletes personalization data implicitly) and the Privacy Center (Delete
 * All History / Delete All Conversations with `skipped_streaming` reporting /
 * Delete My Account deep-link). Every destructive action has its own confirm
 * with the exact scope + backup disclosure (FR-HIS-10).
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Switch } from "@/shared/components/ui/switch";
import { toast } from "@/shared/components/ui/use-toast";
import { clearAllHistory, deleteAllConversations } from "@/web/services/webPortalService";
import type { Settings } from "@/shared/types/settings";

export interface SettingsWriter {
  patch: (patch: Partial<Settings>, label?: string) => void;
  pending: boolean;
}

const BLACKLIST_MAX_ITEMS = 100;
const BLACKLIST_MAX_LEN = 255;

/** `*.bank.com` wildcards allowed; no URL scheme, no `/`, no `:`. */
export function validateBlacklistEntry(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return "Nhập tên miền.";
  if (value.length > BLACKLIST_MAX_LEN) return "Tối đa 255 ký tự.";
  if (value.includes("/") || value.includes(":")) return "Chỉ nhập tên miền — không chứa URL, dấu \"/\" hoặc \":\".";
  if (/\s/.test(value)) return "Tên miền không chứa khoảng trắng.";
  return null;
}

function SettingsRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium">{title}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Privacy Mode
// ---------------------------------------------------------------------------

export function PrivacyModeSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const [confirmOff, setConfirmOff] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label="Privacy Mode" data-rh-privacy-mode>
      <h3 className="mb-1 text-base font-semibold">Privacy Mode</h3>
      <SettingsRow
        title="Bật Privacy Mode"
        hint="Chat/quiz mới không được lưu (ephemeral). Turn đang stream không bị ảnh hưởng."
      >
        <Switch
          aria-label="Bật Privacy Mode"
          checked={settings.privacy_mode_enabled}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (!next) {
              // OFF requires the explicit confirm (spec §4.3).
              setConfirmOff(true);
              return;
            }
            writer.patch({ privacy_mode_enabled: true }, "Privacy Mode");
          }}
        />
      </SettingsRow>
      {settings.privacy_mode_enabled ? (
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground" data-rh-privacy-banner>
          Privacy Mode đang bật — dữ liệu đọc/chat mới trong phiên này không được ghi lại.
        </p>
      ) : null}

      <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tắt Privacy Mode?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Từ bây giờ, hội thoại và lịch sử đọc mới sẽ được lưu lại.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOff(false)}>
              Giữ bật
            </Button>
            <Button
              onClick={() => {
                setConfirmOff(false);
                writer.patch({ privacy_mode_enabled: false }, "Privacy Mode");
              }}
            >
              Tắt Privacy Mode
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Domain Blacklist
// ---------------------------------------------------------------------------

export function BlacklistSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const [entry, setEntry] = useState("");
  const [error, setError] = useState<string | null>(null);

  function addEntry(event: FormEvent): void {
    event.preventDefault();
    const problem = validateBlacklistEntry(entry);
    if (problem) {
      setError(problem);
      return;
    }
    const value = entry.trim().toLowerCase();
    if (settings.blacklisted_domains.includes(value)) {
      setError("Tên miền đã có trong danh sách.");
      return;
    }
    if (settings.blacklisted_domains.length >= BLACKLIST_MAX_ITEMS) {
      setError("Danh sách tối đa 100 mục.");
      return;
    }
    setError(null);
    setEntry("");
    writer.patch({ blacklisted_domains: [...settings.blacklisted_domains, value] }, "Blacklist");
  }

  function removeEntry(value: string): void {
    writer.patch(
      { blacklisted_domains: settings.blacklisted_domains.filter((d) => d !== value) },
      "Blacklist",
    );
  }

  return (
    <section className="rounded-md border p-4" aria-label="Domain blacklist" data-rh-blacklist>
      <h3 className="mb-1 text-base font-semibold">Danh sách chặn tên miền</h3>
      <p className="text-xs text-muted-foreground">
        ReadHead không hoạt động trên các tên miền này. Hỗ trợ wildcard như <code>*.bank.com</code>. Tối đa 100 mục.
      </p>
      <form className="mt-3 flex gap-2" onSubmit={addEntry}>
        <input
          type="text"
          className="w-full rounded-md border bg-background p-2 text-sm"
          placeholder="example.com hoặc *.bank.com"
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          aria-label="Thêm tên miền vào danh sách chặn"
        />
        <Button type="submit" variant="outline" disabled={writer.pending}>
          Thêm
        </Button>
      </form>
      {error ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {settings.blacklisted_domains.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {settings.blacklisted_domains.map((domain) => (
            <li key={domain} className="flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-xs">
              {domain}
              <button
                type="button"
                aria-label={`Xóa ${domain}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => removeEntry(domain)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Chưa chặn tên miền nào.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Data Protection (Feature H — preflight modal blocks by default)
// ---------------------------------------------------------------------------

export function DataProtectionSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const [confirm, setConfirm] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label="Data protection">
      <h3 className="mb-1 text-base font-semibold">Chế độ bảo vệ dữ liệu</h3>
      <SettingsRow
        title="Data Protection Mode"
        hint="Chặn mặc định mọi yêu cầu gửi nội dung trang ra AI cho đến khi bạn duyệt từng lần (preflight modal)."
      >
        <Switch
          aria-label="Data Protection Mode"
          checked={settings.data_protection_mode}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (next) {
              setConfirm(true);
              return;
            }
            writer.patch({ data_protection_mode: false }, "Data Protection");
          }}
        />
      </SettingsRow>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bật chế độ bảo vệ dữ liệu?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Mỗi lần AI đọc nội dung trang sẽ hiện modal duyệt trước — bạn phải đồng ý từng lần gửi. Chế độ này chặn mặc
            định và có thể tắt bất cứ lúc nào.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Hủy
            </Button>
            <Button
              onClick={() => {
                setConfirm(false);
                writer.patch({ data_protection_mode: true }, "Data Protection");
              }}
            >
              Bật
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Personalization Consent
// ---------------------------------------------------------------------------

/**
 * Shared revoke prompt (§4.3, FE-38 + FE-39): consent turning OFF never
 * deletes anything — it offers deep-links to the deletion surfaces and the
 * explicit PATCH only happens on the user's confirm. Used by BOTH the
 * Personalization section and the FE-39 permission summary checkbox.
 */
export function RevokeConsentDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Xóa dữ liệu cá nhân hóa?</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          ReadHead không tự xóa — bạn chọn xóa dữ liệu liên quan từ các nguồn sau:
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>
            <Link to="/dashboard" className="text-primary underline">
              Xóa toàn bộ lịch sử đọc
            </Link>
          </li>
          <li>
            <Link to="/highlights" className="text-primary underline">
              Xóa highlight đã lưu
            </Link>
          </li>
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Để sau
          </Button>
          <Button onClick={onConfirm}>Thu hồi consent</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PersonalizationSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label="Personalization consent">
      <h3 className="mb-1 text-base font-semibold">Cá nhân hóa (Consent)</h3>
      <p className="text-xs text-muted-foreground">
        Cho phép dùng hành vi đọc (không có nội dung trang) để gợi ý hỗ trợ chủ động. Mặc định TẮT. Dữ liệu insight vẫn
        hiển thị khi tắt — gợi ý chủ động là phần cần consent.
      </p>
      <SettingsRow title="Cho phép cá nhân hóa">
        <Switch
          aria-label="Cho phép cá nhân hóa"
          checked={settings.personalization_consent}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (next) {
              writer.patch({ personalization_consent: true }, "Personalization");
              return;
            }
            setConfirmRevoke(true);
          }}
        />
      </SettingsRow>
      {settings.personalization_consent ? (
        <p className="text-xs text-muted-foreground">
          Privacy Mode đang riêng biệt — nếu bật, dữ liệu đọc mới sẽ không được ghi dù consent còn hiệu lực.
        </p>
      ) : null}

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

// ---------------------------------------------------------------------------
// Privacy Center
// ---------------------------------------------------------------------------

export function PrivacyCenterSection(): ReactNode {
  const queryClient = useQueryClient();
  const [confirmHistory, setConfirmHistory] = useState(false);
  const [confirmConversations, setConfirmConversations] = useState(false);

  const wipeHistory = useMutation({
    mutationFn: clearAllHistory,
    onSuccess: () => {
      setConfirmHistory(false);
      toast({ title: "Đã xóa toàn bộ lịch sử đọc", description: "URL hội thoại đã được ẩn danh, hội thoại không bị xóa." });
      void queryClient.invalidateQueries({ queryKey: ["web"] });
    },
    onError: () => toast({ title: "Không xóa được lịch sử", variant: "destructive" }),
  });

  const wipeConversations = useMutation({
    mutationFn: deleteAllConversations,
    onSuccess: (result) => {
      setConfirmConversations(false);
      toast({
        title: `Đã xóa ${result.deleted_count} hội thoại`,
        description:
          result.skipped_streaming > 0
            ? `${result.skipped_streaming} hội thoại vẫn đang stream nên chưa bị xóa.`
            : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["web"] });
    },
    onError: () => toast({ title: "Không xóa được hội thoại", variant: "destructive" }),
  });

  return (
    <section className="rounded-md border p-4" aria-label="Privacy center" data-rh-privacy-center>
      <h3 className="mb-1 text-base font-semibold">Trung tâm quyền riêng tư</h3>
      <p className="text-xs text-muted-foreground">
        Mỗi hành động có phạm vi riêng — đọc kỹ trước khi xác nhận. Dữ liệu đã xóa có thể còn trong bản backup mã hóa
        trong thời gian lưu trữ giới hạn.
      </p>
      <ul className="mt-3 space-y-2 text-sm">
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            Xóa toàn bộ lịch sử đọc
            <span className="block text-xs text-muted-foreground">
              Đồng thời ẩn danh URL hội thoại — hội thoại không bị xóa.
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => setConfirmHistory(true)}>
            Xóa lịch sử
          </Button>
        </li>
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            Xóa toàn bộ hội thoại
            <span className="block text-xs text-muted-foreground">
              Xóa trên mọi thiết bị của bạn. Lịch sử đọc không bị ảnh hưởng.
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => setConfirmConversations(true)}>
            Xóa hội thoại
          </Button>
        </li>
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            Xóa tài khoản
            <span className="block text-xs text-muted-foreground">Xóa vĩnh viễn tài khoản và dữ liệu cá nhân.</span>
          </span>
          <Button variant="outline" size="sm" asChild>
            <Link to="/account">Tới trang tài khoản</Link>
          </Button>
        </li>
      </ul>

      <Dialog open={confirmHistory} onOpenChange={setConfirmHistory}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Xóa toàn bộ lịch sử đọc?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Hành động này không thể hoàn tác. URL của các hội thoại hiện có được ẩn danh; hội thoại không bị xóa. Dữ
            liệu đã xóa có thể còn trong bản backup mã hóa trong thời gian lưu trữ giới hạn.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmHistory(false)}>
              Hủy
            </Button>
            <Button variant="destructive" disabled={wipeHistory.isPending} onClick={() => wipeHistory.mutate()}>
              Xóa lịch sử
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmConversations} onOpenChange={setConfirmConversations}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Xóa toàn bộ hội thoại?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Thao tác này xóa vĩnh viễn tất cả hội thoại trên mọi thiết bị của bạn. Lịch sử đọc không bị ảnh hưởng. Dữ
            liệu đã xóa có thể còn trong bản backup mã hóa trong thời gian lưu trữ giới hạn.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmConversations(false)}>
              Hủy
            </Button>
            <Button
              variant="destructive"
              disabled={wipeConversations.isPending}
              onClick={() => wipeConversations.mutate()}
            >
              Xóa hội thoại
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
