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
 *
 * Validation 2026-12-13: every string goes through i18n (`web.home.*`) —
 * the page follows the synced `ui_language` like the rest of the portal,
 * and the bundled-doc titles/summaries pick their vi/en variant from the
 * same language (the /docs layout keeps its OWN switcher by design, BR-38).
 * Navigation = the shared PortalNav (links + logout).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, CheckCircle2, Search } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DOC_ARTICLES, DOCS_VERSION } from "@/web/docs/articles";
import { isMajorDrift, searchArticles } from "@/web/docs/docSearch";
import { isDriftDismissed as driftDismissedInStorage, markDriftDismissed } from "@/web/docs/driftDismiss";
import type { DocsLang } from "@/web/docs/types";
import { PortalNav } from "@/web/pages/PortalNav";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import {
  buildHandoffFallbackUrl,
  detectExtension,
  sendTokenHandoff,
} from "@/web/auth/extensionHandoff";
import { getAccessToken, getRefreshToken } from "@/web/auth/tokenStore";

type ConnectPhase = "idle" | "not-installed" | "sent" | "fallback";

// Owner UX (2026-12-16): once the token handoff succeeded, remember it so the
// connect card collapses to a slim "connected" row on future visits — the
// big button only returns when the extension disappears (reinstall case).
const HANDOFF_SENT_KEY = "rh.web.extension_handoff_sent";

function readHandoffSent(): boolean {
  try {
    return localStorage.getItem(HANDOFF_SENT_KEY) === "1";
  } catch {
    return false; // private mode — the card behaves exactly as before
  }
}

function markHandoffSent(): void {
  try {
    localStorage.setItem(HANDOFF_SENT_KEY, "1");
  } catch {
    // storage unavailable — nothing to persist, card just stays visible
  }
}

export function HomePage(): ReactNode {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const role = useWebAuthStore((state) => state.user?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [driftDismissedInSession, setDriftDismissed] = useState(false);
  const [connectPhase, setConnectPhase] = useState<ConnectPhase>("idle");
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [extensionId, setExtensionId] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(true);
  const [alreadyConnected, setAlreadyConnected] = useState(readHandoffSent);

  // Bundled docs are vi/en objects — pick the variant matching ui_language.
  const docsLang: DocsLang = i18n.language?.startsWith("en") ? "en" : "vi";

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
    return searchArticles(DOC_ARTICLES, trimmed, docsLang);
  }, [query, docsLang]);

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
      markHandoffSent();
      setAlreadyConnected(true);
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
    <div className="mx-auto max-w-4xl space-y-8 px-6 pb-16 pt-4" data-rh-home>
      <PortalNav />
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="bg-gradient-to-r from-foreground via-foreground to-primary bg-clip-text text-2xl font-bold tracking-tight text-transparent">
            {t("web.home.title")}
          </h1>
          {role === "admin" ? (
            <Button variant="outline" size="sm" onClick={() => navigate("/admin")}>
              {t("web.home.adminPanel")}
            </Button>
          ) : null}
        </div>
      </header>

      {drift && !driftDismissed ? (
        <div
          className="flex items-start justify-between gap-3 rounded-xl border border-primary/30 bg-primary/10 p-3.5 text-sm"
          role="status"
        >
          <p>{t("web.home.driftNotice")}</p>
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
            {t("web.home.driftDismiss")}
          </Button>
        </div>
      ) : null}

      {/* FE-37 connect card (§3: nút "Kết nối extension" trên Trang chủ).
          After a successful handoff (remembered in localStorage) the card
          collapses to a slim connected row — owner UX, 2026-12-16. */}
      {alreadyConnected && extensionId ? (
        <div
          className="flex items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm"
          aria-label={t("web.home.connectTitle")}
          data-rh-home-connect
        >
          <p className="flex items-center gap-2 font-medium text-primary" role="status">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            {t("web.home.connectBadge")}
          </p>
          <button
            type="button"
            className="text-xs text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
            onClick={() => void onConnect()}
            data-rh-home-connect-button=""
          >
            {t("web.home.connectResend")}
          </button>
        </div>
      ) : (
      <section
        className="rounded-xl border border-primary/25 bg-gradient-to-br from-primary/12 via-primary/5 to-transparent p-5 shadow-sm"
        aria-label={t("web.home.connectTitle")}
        data-rh-home-connect
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{t("web.home.connectTitle")}</h2>
          {connectPhase === "sent" ? <Badge>{t("web.home.connectBadge")}</Badge> : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("web.home.connectIntro")}</p>
        {connectPhase === "idle" && !detecting ? (
          <Button className="mt-3" onClick={() => void onConnect()} disabled={!extensionId} data-rh-home-connect-button="">
            {t("web.home.connectButton")}
          </Button>
        ) : null}
        {detecting && connectPhase === "idle" ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            {t("web.home.connectDetecting")}
          </p>
        ) : null}
        {connectPhase === "not-installed" ? (
          <p className="mt-3 text-sm text-muted-foreground" data-rh-home-connect-missing="">
            {t("web.home.connectMissingPrefix")}{" "}
            <Link to="/docs/installation" className="text-primary underline">
              {t("web.home.connectMissingLink")}
            </Link>
            {t("web.home.connectMissingSuffix")}
          </p>
        ) : null}
        {connectPhase === "sent" ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            {t("web.home.connectSent")}
          </p>
        ) : null}
        {connectPhase === "fallback" && fallbackUrl ? (
          <div className="mt-3" data-rh-home-connect-fallback="">
            <p className="text-sm text-muted-foreground">{t("web.home.connectFallback")}</p>
            <Button className="mt-2" size="sm" onClick={() => window.location.assign(fallbackUrl)}>
              {t("web.home.connectFallbackAction")}
            </Button>
          </div>
        ) : null}
      </section>
      )}

      {/* Search (full-text over the bundled docs) */}
      <section aria-label={t("web.home.searchAria")} className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            aria-label={t("web.home.searchLabel")}
            placeholder={t("web.home.searchPlaceholder")}
            className="w-full rounded-xl border border-input bg-card py-3 pl-10 pr-4 text-sm shadow-sm transition-colors placeholder:text-muted-foreground/70 hover:border-primary/40 focus:border-primary"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {results !== null ? (
          results.length === 0 ? (
            <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground" data-rh-search-empty>
              {t("web.home.searchEmpty")}
            </p>
          ) : (
            <ul className="space-y-2">
              {results.map((hit) => (
                <li key={hit.article.id} className="rounded-xl border bg-card p-4 text-sm shadow-sm transition-colors hover:border-primary/40">
                  <Link to={`/docs/${hit.article.id}`} className="font-medium text-primary hover:underline">
                    {hit.article.title[docsLang]}
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">{hit.article.summary?.[docsLang] ?? ""}</p>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </section>

      {/* Guidance cards — bundled docs, offline-first (FE-22) */}
      <section aria-label={t("web.home.guidesAria")} className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">{t("web.home.guidesTitle")}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DOC_ARTICLES.map((article) => (
            <Link
              key={article.id}
              to={`/docs/${article.id}`}
              className="group rounded-xl border bg-card p-4 text-sm shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5"
              data-rh-help-card={article.id}
            >
              <p className="font-medium text-foreground">{article.title[docsLang]}</p>
              <p className="mt-1 text-xs text-muted-foreground">{article.summary?.[docsLang] ?? ""}</p>
              <p className="mt-2.5 flex items-center gap-1 text-xs font-medium text-primary">
                {t("web.home.readArticle")}
                <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </p>
            </Link>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("web.home.bundleNote", { version: DOCS_VERSION })}</p>
      </section>

      <section aria-label={t("web.home.privacyTitle")} className="rounded-xl border border-dashed p-5 text-sm">
        <h2 className="text-base font-semibold tracking-tight">{t("web.home.privacyTitle")}</h2>
        <p className="mt-1 text-muted-foreground">
          {t("web.home.privacyBody")}{" "}
          <Link to="/docs/troubleshooting#doc-troubleshooting-privacy-features" className="text-primary underline underline-offset-2 hover:text-primary/80">
            {t("web.home.privacyLink")}
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
