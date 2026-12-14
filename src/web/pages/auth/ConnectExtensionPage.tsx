/**
 * `/connect-extension` (§2.6 route map — "Public (handoff)", FE-37).
 *
 * The route is public: an anonymous visitor gets a sign-in prompt (the
 * handoff needs a session). For an authed user this page completes the
 * token handoff to an installed extension:
 *  - extension detected  → primary `chrome.runtime.sendMessage` path;
 *    on delivery failure → fallback link to the web-accessible
 *    `chrome-extension://<id>/src/extension/handoff/index.html#…` page
 *    (closes its tab).
 *  - NOT detected        → install guidance; the token UI stays HIDDEN
 *    (Spec v2 scenario "extension chưa cài → portal ẩn handoff UI").
 *
 * Security caveat (§2.6, required in the UI copy): tokens travel through
 * first-party portal JS, only after an explicit user action in a session
 * where the user just signed in — NEVER automatically on page load.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import {
  buildHandoffFallbackUrl,
  detectExtension,
  sendTokenHandoff,
} from "@/web/auth/extensionHandoff";
import { getAccessToken, getRefreshToken } from "@/web/auth/tokenStore";

type Phase = "detecting" | "not-installed" | "ready" | "sent" | "fallback";

export function ConnectExtensionPage(): ReactNode {
  const status = useWebAuthStore((state) => state.status);
  const [phase, setPhase] = useState<Phase>("detecting");
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [extensionId, setExtensionId] = useState<string | null>(null);

  // Run once per mount after the session boot resolves. NOT on every page
  // load with tokens auto-fired — detection only; delivery happens through
  // the explicit button press (§2.6: handoff chỉ sau hành động của user).
  useEffect(() => {
    if (status !== "authed") return;
    let cancelled = false;
    void detectExtension().then((id) => {
      if (cancelled) return;
      if (!id) {
        setPhase("not-installed");
        return;
      }
      setExtensionId(id);
      setPhase("ready");
    });
    return () => {
      cancelled = true;
    };
  }, [status]);

  async function onConnect(): Promise<void> {
    const access = getAccessToken();
    const refresh = getRefreshToken();
    if (!access || !refresh || !extensionId) return;
    const sent = await sendTokenHandoff(extensionId, {
      access_token: access,
      refresh_token: refresh,
      expires_in: 3600,
    });
    if (sent) {
      setPhase("sent");
      return;
    }
    setFallbackUrl(
      buildHandoffFallbackUrl(extensionId, {
        access_token: access,
        refresh_token: refresh,
        expires_in: 3600,
      }),
    );
    setPhase("fallback");
  }

  if (status === "booting") {
    return (
      <main
        role="status"
        aria-live="polite"
        className="flex min-h-screen items-center justify-center bg-background text-foreground"
      >
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold text-foreground">Kết nối extension</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Chuyển phiên đăng nhập từ Web Portal sang extension ReadHead — không
        cần đăng nhập lại.
      </p>

      {status === "anon" ? (
        <div className="mt-6 rounded-md border border-border bg-card p-4 text-sm">
          <p className="text-foreground">Bạn chưa đăng nhập.</p>
          <Link
            to="/login?redirect=%2Fconnect-extension"
            className="mt-2 inline-block font-medium text-primary underline"
          >
            Đăng nhập để kết nối extension
          </Link>
        </div>
      ) : phase === "detecting" ? (
        <div role="status" className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          Đang tìm extension ReadHead trong trình duyệt…
        </div>
      ) : phase === "not-installed" ? (
        <div className="mt-6 rounded-md border border-border bg-card p-4 text-sm" data-rh-connect-not-installed="">
          <p className="font-medium text-foreground">Chưa phát hiện extension ReadHead.</p>
          <p className="mt-2 text-muted-foreground">
            Hãy cài đặt extension trước, mở lại trang này rồi bấm kết nối. Xem
            hướng dẫn cài đặt tại{" "}
            <Link to="/docs/installation" className="text-primary underline">
              Trung tâm trợ giúp
            </Link>
            .
          </p>
        </div>
      ) : phase === "sent" ? (
        <div
          className="mt-6 rounded-md border border-border bg-card p-4 text-sm"
          data-rh-connect-sent=""
          role="status"
        >
          <p className="font-medium text-foreground">Đã kết nối extension!</p>
          <p className="mt-2 text-muted-foreground">
            Extension đã nhận và xác thực phiên đăng nhập. Bạn có thể đóng tab
            này và mở Side Panel để bắt đầu đọc.
          </p>
        </div>
      ) : phase === "fallback" && fallbackUrl ? (
        <div className="mt-6 rounded-md border border-border bg-card p-4 text-sm" data-rh-connect-fallback="">
          <p className="font-medium text-foreground">Cần một bước cuối cùng.</p>
          <p className="mt-2 text-muted-foreground">
            Không gửi được phiên trực tiếp. Mở trang kết nối của extension — nó
            sẽ nhận phiên rồi tự đóng tab.
          </p>
          <Button className="mt-3 w-full" onClick={() => window.location.assign(fallbackUrl)}>
            Mở ReadHand để hoàn tất
          </Button>
        </div>
      ) : (
        <div className="mt-6 rounded-md border border-border bg-card p-4 text-sm" data-rh-connect-ready="">
          <p className="font-medium text-foreground">Đã phát hiện extension ReadHead.</p>
          <Button className="mt-3 w-full" onClick={() => void onConnect()} data-rh-connect-button="">
            Kết nối với extension
          </Button>
        </div>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
        Token chỉ được chuyển trong phiên đăng nhập của chính bạn, qua kết nối
        first-party giữa Web Portal và extension; không bao giờ được ghi log.
      </p>
    </main>
  );
}
