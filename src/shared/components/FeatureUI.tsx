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
export function LoadingState({ label = "Đang tải…" }: { label?: string }) {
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
  if (!total) return null;
  return (
    <nav className="pagination" aria-label="Phân trang">
      <span>
        {total.toLocaleString("vi")} mục · {page}/{Math.max(pages, 1)}
      </span>
      <div>
        <Button
          variant="outline"
          size="icon"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Trang trước"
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
    return url ? new URL(url).hostname : "Nguồn đã ẩn";
  } catch {
    return "Nguồn không khả dụng";
  }
}
export function SourceLink({
  url,
  children,
}: {
  url: string | null;
  children?: ReactNode;
}) {
  if (!url || !/^https?:\/\//i.test(url))
    return <span className="muted text-xs">Nguồn đã ẩn</span>;
  return (
    <a className="source-link" href={url} target="_blank" rel="noreferrer">
      {children || sourceHost(url)} ↗
    </a>
  );
}
