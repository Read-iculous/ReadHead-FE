/**
 * Web portal error mapping (FE-20, ui/web-dashboard.md §2/§6).
 * Every mapped code → a specific Vietnamese message; unmapped codes fall back
 * to the generic banner carrying the raw `detail` (never swallow unknowns).
 */
import { ApiError } from "@/shared/services/apiClient";

type ApiErrorLike = { status?: number; code?: string; detail?: string; retryAfter?: number };

/** Normalize anything thrown into an ApiError-shaped view. */
export function toApiErrorView(error: unknown): Required<Pick<ApiErrorLike, "status" | "code">> & { detail: string; retryAfter?: number } {
  if (error instanceof ApiError) {
    return { status: error.status, code: error.code, detail: error.message, retryAfter: error.retryAfter };
  }
  const like = (error ?? {}) as ApiErrorLike;
  return {
    status: like.status ?? 0,
    code: like.code ?? "UNKNOWN",
    detail: like.detail ?? "Đã xảy ra lỗi không mong muốn.",
    retryAfter: like.retryAfter,
  };
}

/** Login/register/forgot — anti-enumeration neutral copy (§2.1/§2.2). */
export function authFlowMessage(view: ReturnType<typeof toApiErrorView>): string {
  const { status, code, detail } = view;
  if (status === 0) return "Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.";
  switch (code) {
    case "INVALID_CREDENTIALS":
      return "Email hoặc mật khẩu chưa đúng. Hãy thử lại hoặc đặt lại mật khẩu.";
    case "EMAIL_ALREADY_EXISTS":
      return "Một tài khoản với email này có thể đã tồn tại — thử đăng nhập hoặc đặt lại mật khẩu.";
    case "USER_SUSPENDED":
      return "Tài khoản của bạn đã bị tạm khóa.";
    case "EMAIL_NOT_VERIFIED":
      return "Hãy xác thực email trước khi đăng nhập — kiểm tra hộp thư của bạn.";
    case "SERVICE_DEGRADED":
      return "Đăng nhập bằng nhà cung cấp ngoài chưa được cấu hình trên máy chủ. Hãy dùng email và mật khẩu.";
    case "OAUTH_EMAIL_MISSING":
      return "Tài khoản nhà cung cấp ngoài không có email xác thực — dùng email và mật khẩu hoặc xác thực email tại nhà cung cấp.";
    case "OAUTH_STATE_MISMATCH":
      return "Phiên đăng nhập ngoài không hợp lệ hoặc đã hết hạn — hãy thử lại.";
    case "UNSUPPORTED_LANGUAGE":
      return "Ngôn ngữ không được hỗ trợ. Vui lòng chọn lại.";
    case "RATE_LIMIT_EXCEEDED":
      return view.retryAfter && view.retryAfter > 0
        ? `Quá nhiều yêu cầu. Thử lại sau ${view.retryAfter}s.`
        : "Quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.";
    case "VALIDATION_ERROR":
      return detail || "Dữ liệu chưa hợp lệ — kiểm tra lại các trường.";
    default:
      return detail || "Đã xảy ra lỗi. Vui lòng thử lại.";
  }
}

/** Account-change specific codes surface inline, never as a generic 400. */
export function accountChangeMessage(view: ReturnType<typeof toApiErrorView>): string {
  const { status, code } = view;
  if (status === 0) return "Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.";
  switch (code) {
    case "EMAIL_ALREADY_EXISTS":
      return "Email này đã được dùng bởi tài khoản khác.";
    case "NO_PASSWORD_SET":
      return "Tài khoản chưa có mật khẩu (đăng nhập bằng OAuth). Hãy đặt mật khẩu qua liên kết \"Quên mật khẩu\".";
    case "INVALID_CREDENTIALS":
      return "Mật khẩu hiện tại chưa đúng.";
    case "SAME_PASSWORD":
      return "Mật khẩu mới trùng với mật khẩu hiện tại.";
    default:
      return authFlowMessage(view);
  }
}
