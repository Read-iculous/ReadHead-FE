/**
 * `/goodbye` (§2.5) — terminal page after successful account deletion.
 * No links back into the portal: the session no longer exists.
 */
import { Link } from "react-router-dom";

export function GoodbyePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-semibold text-foreground">Tài khoản đã được xóa</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Toàn bộ dữ liệu của bạn đã được xóa khỏi ReadHead. Cảm ơn bạn đã từng sử dụng.
      </p>
      <Link to="/register" className="mt-6 text-sm font-medium text-primary underline">
        Tạo tài khoản mới
      </Link>
    </main>
  );
}
