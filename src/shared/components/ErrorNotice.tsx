import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { AlertCircle } from "lucide-react";
import { ApiError } from "@/shared/services/apiClient";
interface ErrorNoticeProps {
  error: unknown;
  retry?: () => void;
}
export function ErrorNotice({ error, retry }: ErrorNoticeProps) {
  useInterfaceLanguage();
  if (!error) return null;
  return (
    <div className="notice notice-error" role="alert">
      <AlertCircle size={17} className="shrink-0" />
      <span>
        {error instanceof Error
          ? t(error.message)
          : t("Có lỗi xảy ra. Vui lòng thử lại.")}
        {error instanceof ApiError && error.retryAfter
          ? t(" Thử lại sau {{seconds}} giây.", { seconds: error.retryAfter })
          : ""}
        {error instanceof ApiError && error.requestId && (
          <small className="block mt-1">
            {t("Mã yêu cầu:")} {error.requestId}
          </small>
        )}
      </span>
      {retry && (
        <button className="text-link shrink-0" onClick={retry}>
          {t("Thử lại")}
        </button>
      )}
    </div>
  );
}
