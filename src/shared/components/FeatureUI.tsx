import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { ArrowLeft, ArrowRight, Inbox, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./ui/button";
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Inbox size={25} strokeWidth={1.4} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function LoadingState({ label = t("Đang tải…") }: { label?: string }) {
  useInterfaceLanguage();
  return (
    <div className="feature-loading" role="status">
      <LoaderCircle className="animate-spin" size={18} />
      {label}
    </div>
  );
}
export function Pagination({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  useInterfaceLanguage();
  if (!total) return null;
  return (
    <nav className="pagination" aria-label={t("Phân trang")}>
      <span>
        {total.toLocaleString("vi")} {t("mục ·")} {page}/{Math.max(pages, 1)}
      </span>
      <div>
        <Button
          variant="outline"
          size="icon"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label={t("Trang trước")}
        >
          <ArrowLeft size={15} />
        </Button>
        <Button
          variant="outline"
          size="icon"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Trang sau"
        >
          <ArrowRight size={15} />
        </Button>
      </div>
    </nav>
  );
}
export const dateLabel = (date: string) =>
  new Intl.DateTimeFormat("vi", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(date));
export function sourceHost(url: string | null) {
  try {
    return url ? new URL(url).hostname : t("Nguồn đã ẩn");
  } catch {
    return t("Nguồn không khả dụng");
  }
}
export function SourceLink({
  url,
  children,
}: {
  url: string | null;
  children?: ReactNode;
}) {
  useInterfaceLanguage();
  if (!url || !/^https?:\/\//i.test(url))
    return <span className="muted text-xs">{t("Nguồn đã ẩn")}</span>;
  return (
    <a className="source-link" href={url} target="_blank" rel="noreferrer">
      {children || sourceHost(url)} ↗
    </a>
  );
}
