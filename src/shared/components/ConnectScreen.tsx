import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import {
  ArrowRight,
  BookOpen,
  Fingerprint,
  Languages,
  LockKeyhole,
  ScanText,
  Server,
  UserRound,
} from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/shared/services/apiClient";
import { writeSession } from "@/shared/services/session";
import { API_ORIGIN, normalizeApiOrigin } from "@/shared/services/config";
import type { Envelope, User } from "@/shared/types/api";
import { Button } from "./ui/button";
import { ErrorNotice } from "./ErrorNotice";
export function ConnectScreen({ compact = false }: { compact?: boolean }) {
  useInterfaceLanguage();
  const [mode, setMode] = useState<"new" | "restore">("new");
  const [name, setName] = useState("");
  const [userId, setUserId] = useState("");
  const [server, setServer] = useState(API_ORIGIN);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Retained across manual retries, so a lost response cannot create duplicates.
  const setup = useRef<{
    name: string;
    origin: string;
    id: string;
  }>();
  async function connect(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const origin = normalizeApiOrigin(server);
      let user: User;
      if (mode === "new") {
        const fullName = name.trim();
        if (!fullName || fullName.length > 150)
          throw new Error(t("Tên hiển thị cần từ 1 đến 150 ký tự."));
        if (
          !setup.current ||
          setup.current.name !== fullName ||
          setup.current.origin !== origin
        )
          setup.current = { name: fullName, origin, id: crypto.randomUUID() };
        const result = await api<Envelope<User>>("/profiles", {
          method: "POST",
          public: true,
          apiOrigin: origin,
          json: { full_name: fullName, profile_id: setup.current.id },
        });
        user = result.data;
      } else {
        const id = userId.trim();
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          )
        )
          throw new Error(t("Mã hồ sơ phải là UUID hợp lệ."));
        user = (
          await api<Envelope<User>>("/users/me", {
            public: true,
            apiOrigin: origin,
            headers: { "X-User-ID": id },
          })
        ).data;
      }
      await writeSession({
        userId: user.id,
        identity: crypto.randomUUID(),
        apiOrigin: origin,
      });
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.body.code === "PROFILE_ID_CONFLICT"
      )
        setup.current = undefined;
      setError(
        failure instanceof ApiError && failure.status === 404 && mode === "new"
          ? new Error(
              t(
                "Máy chủ chưa hỗ trợ tạo hồ sơ bằng tên. Hãy cập nhật backend hoặc dùng mã hồ sơ đã có.",
              ),
            )
          : failure,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="connect-screen">
      <div className="eyebrow">
        <span className="status-dot" />
        {t("KHÔNG GIAN ĐỌC CỦA BẠN")}
      </div>
      <div className="hero-book">
        <BookOpen size={39} strokeWidth={1.4} />
        <span className="hero-spark">✦</span>
      </div>
      <h1>
        {compact ? (
          t("Bắt đầu cùng ReadHead")
        ) : (
          <>
            {t("Đọc sâu hơn.")}
            <br />
            <span>{t("Hiểu rõ hơn.")}</span>
          </>
        )}
      </h1>
      <p className="intro">
        {t(
          "Một người bạn đồng hành nhỏ, giúp những bài đọc khó trở nên dễ hiểu.",
        )}
      </p>
      <div className="feature-list">
        <span>
          <ScanText size={16} />
          {t("Giải thích & tóm tắt")}
        </span>
        <span>
          <Languages size={16} />
          {t("Dịch theo ngữ cảnh")}
        </span>
        <span>
          <LockKeyhole size={16} />
          {t("API key của riêng bạn")}
        </span>
      </div>
      <div className="segmented connect-modes" aria-label={t("Kết nối hồ sơ")}>
        <button
          type="button"
          aria-pressed={mode === "new"}
          disabled={busy}
          onClick={() => {
            setMode("new");
            setError(null);
          }}
        >
          {t("Người dùng mới")}
        </button>
        <button
          type="button"
          aria-pressed={mode === "restore"}
          disabled={busy}
          onClick={() => {
            setMode("restore");
            setError(null);
          }}
        >
          {t("Đã có hồ sơ")}
        </button>
      </div>
      <form onSubmit={(event) => void connect(event)} className="connect-form">
        {mode === "new" ? (
          <>
            <label htmlFor="display-name">
              <UserRound size={16} />
              {t("Tên hiển thị")}
            </label>
            <input
              id="display-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("Bạn muốn ReadHead gọi bạn là gì?")}
              required
              maxLength={150}
              autoComplete="nickname"
              disabled={busy}
            />
          </>
        ) : (
          <>
            <label htmlFor="user-id">
              <Fingerprint size={16} />
              {t("Mã hồ sơ (User ID)")}
            </label>
            <input
              id="user-id"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              placeholder={t("Dán mã hồ sơ của bạn")}
              required
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
            />
          </>
        )}
        <label htmlFor="readhead-server">
          <Server size={15} />
          {t("Máy chủ ReadHead")}
        </label>
        <input
          id="readhead-server"
          type="url"
          value={server}
          onChange={(event) => setServer(event.target.value)}
          placeholder="https://readhead.example.com"
          required
          spellCheck={false}
          autoComplete="url"
          disabled={busy}
        />
        <p className="helper server-helper">
          {t(
            "Dùng địa chỉ máy chủ do người chia sẻ cung cấp. localhost chỉ dùng được trên máy đang chạy backend.",
          )}
        </p>
        <ErrorNotice error={error} />
        <Button
          type="submit"
          disabled={
            busy ||
            !(mode === "new" ? name.trim() : userId.trim()) ||
            !server.trim()
          }
          className="w-full"
        >
          {busy
            ? t("Đang kết nối…")
            : mode === "new"
              ? t("Tạo hồ sơ & bắt đầu")
              : t("Kết nối hồ sơ")}
          <ArrowRight size={16} />
        </Button>
        <p className="helper">
          {mode === "new"
            ? t(
                "Mỗi người có hồ sơ riêng, kể cả khi trùng tên. Kết nối được nhớ trên trình duyệt này.",
              )
            : t(
                "Dùng đúng máy chủ đã tạo hồ sơ. Tên hiển thị không dùng để khôi phục dữ liệu.",
              )}
        </p>
      </form>
    </main>
  );
}
