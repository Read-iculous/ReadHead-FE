import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useEffect, useState } from "react";
import {
  BookOpen,
  Library,
  ChartNoAxesCombined,
  Settings2,
  LifeBuoy,
  ArrowUpRight,
  Search,
} from "lucide-react";
import { AppProvider } from "@/shared/components/AppProvider";
import { Brand } from "@/shared/components/Brand";
import { LibraryView } from "@/shared/components/LibraryView";
import { InsightsView } from "@/shared/components/InsightsView";
import { Options } from "@/extension/options/OptionsApp";
import { useAccount } from "@/shared/hooks/useAccount";
import { helpContent } from "./helpContent";
function Dashboard() {
  useInterfaceLanguage();
  const [view, setView] = useState(location.hash.slice(1) || "overview");
  const { user, settings } = useAccount();
  useEffect(() => {
    const change = () => setView(location.hash.slice(1) || "overview");
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return (
    <div className="portal-layout">
      <aside className="portal-sidebar">
        <p className="eyebrow">{t("KHÔNG GIAN ĐỌC")}</p>
        {[
          ["overview", t("Tổng quan"), ChartNoAxesCombined],
          ["library", t("Thư viện"), Library],
          ["settings", t("Cài đặt"), Settings2],
        ].map(([id, label, Icon]) => {
          const Glyph = Icon as typeof BookOpen;
          return (
            <a
              key={String(id)}
              href={`#${id}`}
              aria-current={view === id ? "page" : undefined}
            >
              <Glyph size={18} />
              {String(label)}
            </a>
          );
        })}
        <a href="/help/">
          <LifeBuoy size={18} />
          {t("Trợ giúp")}
          <ArrowUpRight size={14} />
        </a>
        <div className="portal-profile">
          <span className="eyebrow">{t("ĐANG KẾT NỐI")}</span>
          <strong>{user.data?.full_name || t("Hồ sơ của bạn")}</strong>
          <p className="helper">
            {t("Dùng cùng ID và backend để xem dữ liệu từ extension.")}
          </p>
        </div>
      </aside>
      <div className="portal-content">
        {view === "settings" ? (
          <Options />
        ) : view === "library" ? (
          <LibraryView
            privateMode={Boolean(settings.data?.privacy_mode_enabled)}
            busy={false}
            portal
            onResume={async () => {
              throw new Error(
                t("Mở bài viết trong extension để tiếp tục hội thoại."),
              );
            }}
          />
        ) : (
          <>
            <div className="portal-welcome">
              <span className="eyebrow">{t("MỖI NGÀY MỘT CHÚT")}</span>
              <h1>
                {t("Chào")} {user.data?.full_name || t("bạn")},<br />
                <span>{t("cùng nhìn lại hành trình đọc.")}</span>
              </h1>
              <p>
                {t(
                  "Những bài đã đọc, điều đã hiểu và ý tưởng bạn muốn giữ lại.",
                )}
              </p>
            </div>
            <InsightsView
              consent={Boolean(settings.data?.personalization_consent)}
              onSettings={() => {
                location.hash = "settings";
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
export function HelpSite() {
  const [search, setSearch] = useState("");
  const [language, setLanguage] = useState<"vi" | "en">("vi");
  const items = helpContent.filter((item) =>
    `${item.title} ${item.enTitle} ${item[language]}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  return (
    <div className="help-shell">
      <header className="help-header">
        <a href="/portal/" aria-label="ReadHead Portal">
          <Brand />
        </a>
        <select
          aria-label="Language"
          value={language}
          onChange={(event) => setLanguage(event.target.value as "vi" | "en")}
        >
          <option value="vi">Tiếng Việt</option>
          <option value="en">English</option>
        </select>
      </header>
      <main>
        <div className="help-hero">
          <span className="eyebrow">READHEAD · HELP CENTER</span>
          <h1>
            {language === "vi"
              ? "Đọc thoải mái hơn.\nBắt đầu từ đây."
              : "A little help for\nbetter reading."}
          </h1>
          <p>
            {language === "vi"
              ? "Hướng dẫn ngắn gọn cho không gian đọc của bạn."
              : "Practical guides for your reading space."}
          </p>
          <label className="help-search">
            <Search size={19} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={
                language === "vi"
                  ? "Tìm cách cài đặt, API key, quyền riêng tư…"
                  : "Search installation, API keys, privacy…"
              }
              aria-label={language === "vi" ? "Tìm hướng dẫn" : "Search guides"}
            />
          </label>
        </div>
        <div className="help-layout">
          <nav aria-label="Help topics">
            {items.map((item) => (
              <a key={item.id} href={`#${item.id}`}>
                {language === "vi" ? item.title : item.enTitle}
              </a>
            ))}
          </nav>
          <div>
            {items.length === 0 && (
              <p role="status">
                {language === "vi"
                  ? "Chưa tìm thấy hướng dẫn phù hợp."
                  : "No matching guides."}
              </p>
            )}
            {items.map((item) => (
              <article className="help-article" id={item.id} key={item.id}>
                <h2>{language === "vi" ? item.title : item.enTitle}</h2>
                {item[language].split("\n").map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </article>
            ))}
          </div>
        </div>
      </main>
      <footer>
        ReadHead ·{" "}
        {language === "vi"
          ? "Hỗ trợ đọc bằng API key của bạn."
          : "Reading assistance with your own API key."}
      </footer>
    </div>
  );
}
export default function WebApp() {
  useInterfaceLanguage();
  return location.pathname.startsWith("/help") ? (
    <HelpSite />
  ) : (
    <AppProvider surface="portal">
      <Dashboard />
    </AppProvider>
  );
}
