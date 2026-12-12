/**
 * `/` (§3, FE-38) — Trang chủ = Help Center. After login regular users land
 * here (admins go to `/admin`, handled at the auth entry):
 *  - Feature + config guidance built from the FE-22 bundled docs (works
 *    offline, CSP-compliant — zero CDN/remote content);
 *  - Real-time search with the zero-result empty state (never a blank pane);
 *  - Version-drift banner (MAJOR drift only, dismissible — same rule as the
 *    docs layout);
 *  - The FE-37 "Kết nối với extension" card MOVED here from the dashboard:
 *    explicit-button handoff only (never on page load), install guidance
 *    when the extension is absent, `handoff.html` fallback on failure.
 *  - Privacy FAQ keeps the required disclosure line.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DOC_ARTICLES, DOCS_VERSION } from "@/web/docs/articles";
import { isMajorDrift, searchArticles } from "@/web/docs/docSearch";
import { isDriftDismissed as driftDismissedInStorage, markDriftDismissed } from "@/web/docs/driftDismiss";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import {
  buildHandoffFallbackUrl,
  detectExtension,
  sendTokenHandoff,
} from "@/web/auth/extensionHandoff";
import { getAccessToken, getRefreshToken } from "@/web/auth/tokenStore";

const NAV_LINKS: Array<{ to: string; label: string }> = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/highlights", label: "Highlights" },
  { to: "/conversations", label: "Hội thoại" },
  { to: "/quiz", label: "Quiz" },
  { to: "/settings", label: "Cài đặt" },
  { to: "/preferences", label: "Hệ thống" },
  { to: "/account", label: "Tài khoản" },
];

type ConnectPhase = "idle" | "not-installed" | "sent" | "fallback";

export function HomePage(): ReactNode {
  const navigate = useNavigate();
  const role = useWebAuthStore((state) => state.user?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [driftDismissedInSession, setDriftDismissed] = useState(false);
  const [connectPhase, setConnectPhase] = useState<ConnectPhase>("idle");
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [extensionId, setExtensionId] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(true);

  // Version drift: the extension may hand its version via ?ext_version=
  // (same rule as the docs layout — MAJOR drift only, patch/minor never warn).
  const extVersionParam = searchParams.get("ext_version") ?? "";
  const drift = isMajorDrift(DOCS_VERSION, extVersionParam);
  // Dismissal honours the URL param (survives reload of the same deep link)
  // exactly like DocsLayout, remembers the decision for the whole tab session
  // via sessionStorage (F-L11/F04-C5), and warns again on a NEW extension
  // version only.
  const driftDismissed =
    driftDismissedInSession ||
    searchParams.get("drift_dismissed") === "1" ||
    driftDismissedInStorage(extVersionParam);

  // Detect the extension once on mount — detection only, no token is ever
  // fired without the explicit button press (§2.6 required caveat).
  useEffect(() => {
    let cancelled = false;
    void detectExtension().then((id) => {
      if (cancelled) return;
      setDetecting(false);
      setExtensionId(id);
      if (!id) setConnectPhase("not-installed");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const results = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return null;
    return searchArticles(DOC_ARTICLES, trimmed, "vi");
  }, [query]);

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
      setConnectPhase("sent");
      return;
    }
    setFallbackUrl(
      buildHandoffFallbackUrl(extensionId, {
        access_token: access,
        refresh_token: refresh,
        expires_in: 3600,
      }),
    );
    setConnectPhase("fallback");
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 p-6" data-rh-home>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Trung tâm trợ giúp ReadHead</h1>
          {role === "admin" ? (
            <Button variant="outline" size="sm" onClick={() => navigate("/admin")}>
              Trang quản trị
            </Button>
          ) : null}
        </div>
        <nav className="flex flex-wrap gap-3 text-sm" aria-label="Điều hướng portal">
          {NAV_LINKS.map((link) => (
            <Link key={link.to} to={link.to} className="text-primary underline" data-rh-home-nav={link.to}>
              {link.label}
            </Link>
          ))}
        </nav>
      </header>

      {drift && !driftDismissed ? (
        <div
          className="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/40 p-3 text-sm"
          role="status"
        >
          <p>
            Bạn đang xem tài liệu cho phiên bản cũ — một số bước có thể khác với phiên bản extension bạn đang dùng.
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDriftDismissed(true);
              markDriftDismissed(extVersionParam);
              const next = new URLSearchParams(searchParams);
              next.set("drift_dismissed", "1");
              setSearchParams(next, { replace: true });
            }}
          >
            Đã hiểu
          </Button>
        </div>
      ) : null}

      {/* FE-37 connect card (§3: nút "Kết nối extension" trên Trang chủ) */}
      <section className="rounded-md border p-4" aria-label="Kết nối extension" data-rh-home-connect>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">Kết nối với extension</h2>
          {connectPhase === "sent" ? <Badge>Đã kết nối</Badge> : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Đã đăng nhập trên web và mới cài extension? Chuyển phiên đăng nhập sang extension mà không cần đăng nhập
          lại. Token chỉ được gửi sau khi bạn bấm nút — không bao giờ tự động khi tải trang.
        </p>
        {connectPhase === "idle" && !detecting ? (
          <Button className="mt-3" onClick={() => void onConnect()} disabled={!extensionId} data-rh-home-connect-button="">
            Kết nối với extension
          </Button>
        ) : null}
        {detecting && connectPhase === "idle" ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            Đang tìm extension ReadHead…
          </p>
        ) : null}
        {connectPhase === "not-installed" ? (
          <p className="mt-3 text-sm text-muted-foreground" data-rh-home-connect-missing="">
            Chưa phát hiện extension ReadHead.{" "}
            <Link to="/docs/installation" className="text-primary underline">
              Xem hướng dẫn cài đặt
            </Link>
            . Sau khi cài, quay lại đây và bấm kết nối.
          </p>
        ) : null}
        {connectPhase === "sent" ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            Extension đã nhận và xác thực phiên đăng nhập. Mở Side Panel để bắt đầu đọc.
          </p>
        ) : null}
        {connectPhase === "fallback" && fallbackUrl ? (
          <div className="mt-3" data-rh-home-connect-fallback="">
            <p className="text-sm text-muted-foreground">
              Không gửi được phiên trực tiếp — mở trang kết nối của extension để hoàn tất (nó tự đóng tab sau khi
              nhận).
            </p>
            <Button className="mt-2" size="sm" onClick={() => window.location.assign(fallbackUrl)}>
              Hoàn tất kết nối
            </Button>
          </div>
        ) : null}
      </section>

      {/* Search (full-text over the bundled docs) */}
      <section aria-label="Tìm kiếm trợ giúp" className="space-y-3">
        <input
          type="search"
          aria-label="Tìm kiếm tài liệu"
          placeholder="Tìm hướng dẫn — ví dụ: cài đặt, BYOK, dyslexia…"
          className="w-full rounded-md border bg-background p-3 text-sm"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {results !== null ? (
          results.length === 0 ? (
            <p className="rounded-md border p-3 text-sm text-muted-foreground" data-rh-search-empty>
              Không có bài nào khớp từ khóa. Thử từ khóa khác, hoặc duyệt toàn bộ danh sách bên dưới.
            </p>
          ) : (
            <ul className="space-y-2">
              {results.map((hit) => (
                <li key={hit.article.id} className="rounded-md border p-3 text-sm">
                  <Link to={`/docs/${hit.article.id}`} className="font-medium text-primary underline">
                    {hit.article.title.vi}
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">{hit.article.summary?.vi ?? ""}</p>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </section>

      {/* Guidance cards — bundled docs, offline-first (FE-22) */}
      <section aria-label="Hướng dẫn sử dụng" className="space-y-3">
        <h2 className="text-base font-semibold">Hướng dẫn tính năng &amp; cấu hình</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DOC_ARTICLES.map((article) => (
            <Link
              key={article.id}
              to={`/docs/${article.id}`}
              className="rounded-md border p-4 text-sm transition-colors hover:bg-muted/40"
              data-rh-help-card={article.id}
            >
              <p className="font-medium text-foreground">{article.title.vi}</p>
              <p className="mt-1 text-xs text-muted-foreground">{article.summary?.vi ?? ""}</p>
              <p className="mt-2 text-xs text-primary">Xem bài viết →</p>
            </Link>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Nội dung hướng dẫn đóng gói theo bản build (hoạt động khi offline, không tải từ CDN) — phiên bản tài liệu
          v{DOCS_VERSION}.
        </p>
      </section>

      <section aria-label="Quyền riêng tư" className="rounded-md border p-4 text-sm">
        <h2 className="text-base font-semibold">Quyền riêng tư</h2>
        <p className="mt-1 text-muted-foreground">
          Nội dung bạn chủ động copy ra ngoài extension nằm ngoài tầm bảo vệ của ReadHead. Xem chi tiết trong{" "}
          <Link to="/docs/troubleshooting#doc-troubleshooting-privacy-features" className="text-primary underline">
            tài liệu quyền riêng tư
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
