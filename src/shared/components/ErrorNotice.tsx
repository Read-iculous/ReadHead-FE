import { AlertCircle } from "lucide-react";
import { ApiError } from "@/shared/services/apiClient";
interface ErrorNoticeProps {
  error: unknown;
  retry?: () => void;
}
export function ErrorNotice({ error, retry }: ErrorNoticeProps) {
  if (!error) return null;
  return (
    <div className="notice notice-error" role="alert">
      <AlertCircle size={17} className="shrink-0" />
      <span>
        {error instanceof Error
          ? error.message
          : "Có lỗi xảy ra. Vui lòng thử lại."}
        {error instanceof ApiError && error.retryAfter
          ? ` Thử lại sau ${error.retryAfter} giây.`
          : ""}
        {error instanceof ApiError && error.requestId && (
          <small className="block mt-1">Mã yêu cầu: {error.requestId}</small>
        )}
      </span>
      {retry && (
        <button className="text-link shrink-0" onClick={retry}>
          Thử lại
        </button>
      )}
    </div>
  );
}
