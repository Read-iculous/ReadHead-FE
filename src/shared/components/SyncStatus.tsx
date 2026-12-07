import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw, WifiOff } from "lucide-react";
import {
  flushSync,
  inspectQueued,
  queueItems,
  resolveQueued,
  subscribeSync,
  type QueueItem,
} from "@/shared/services/syncEngine";
import { Button } from "./ui/button";
import { ErrorNotice } from "./ErrorNotice";
export function SyncStatus({ compact = false }: { compact?: boolean }) {
  useInterfaceLanguage();
  const [queue, setQueue] = useState<
    Array<{
      key: string;
      value: QueueItem;
    }>
  >([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [time, setTime] = useState("");
  const client = useQueryClient();
  const load = useCallback(() => {
    void queueItems().then(setQueue).catch(setError);
  }, []);
  const sync = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await flushSync();
      setTime(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
      await client.invalidateQueries();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
      load();
    }
  }, [client, load]);
  useEffect(() => {
    load();
    const stop = subscribeSync(() => {
      load();
      void client.invalidateQueries({ queryKey: ["resource"] });
      void client.invalidateQueries({ queryKey: ["settings"] });
    });
    const change = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void sync();
    };
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      stop();
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, [load, sync, client]);
  if (compact && online && queue.length === 0 && !error) return null;
  return (
    <section
      className={compact ? "notice sync-compact" : "settings-card"}
      aria-label={t("Đồng bộ dữ liệu")}
    >
      <div className="section-title">
        {online ? <RefreshCw size={18} /> : <WifiOff size={18} />}
        <div>
          <h2>{online ? t("Đồng bộ dữ liệu") : t("Bạn đang ngoại tuyến")}</h2>
          <p>
            {queue.length
              ? t("{{count}} thay đổi đang chờ", { count: queue.length })
              : t("Bản nháp lưu trên máy. Yêu cầu AI cần kết nối.")}
          </p>
        </div>
      </div>
      <ErrorNotice error={error} />
      {time && (
        <p className="helper flex gap-1">
          <CheckCircle2 size={13} />
          {t("Đã kiểm tra lúc")} {time}
        </p>
      )}
      {queue.map(({ key, value }) => (
        <div className="sync-item" key={key}>
          <strong>
            {value.mutation.entity_type} · {value.mutation.action}
          </strong>
          <p className="helper">
            {value.detail || t("Chờ kết nối để gửi thay đổi")}
          </p>
          {value.state === "conflict" && (
            <>
              <div className="sync-diff">
                <div>
                  <b>{t("Trên máy")}</b>
                  <pre>{JSON.stringify(value.mutation.payload, null, 2)}</pre>
                </div>
                <div>
                  <b>{t("Máy chủ")}</b>
                  <pre>
                    {value.server
                      ? JSON.stringify(value.server, null, 2)
                      : t(
                          "Chưa xác định. Mở thư viện và kiểm tra bản máy chủ.",
                        )}
                  </pre>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="small"
                  variant="outline"
                  disabled={!online}
                  onClick={() =>
                    void inspectQueued(key).then(load).catch(setError)
                  }
                >
                  Kiểm tra bản máy chủ
                </Button>
                <Button
                  size="small"
                  variant="outline"
                  onClick={() =>
                    void resolveQueued(key, false).then(load).catch(setError)
                  }
                >
                  {t("Bỏ thay đổi trên máy")}
                </Button>
                <Button
                  size="small"
                  disabled={!value.server || Boolean(value.server.is_deleted)}
                  onClick={() =>
                    void resolveQueued(key, true).then(sync).catch(setError)
                  }
                >
                  {t("Giữ bản trên máy")}
                </Button>
              </div>
            </>
          )}
        </div>
      ))}
      <Button
        variant="outline"
        disabled={busy || !online}
        onClick={() => void sync()}
      >
        <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
        {busy ? t("Đang đồng bộ…") : t("Làm mới dữ liệu")}
      </Button>
    </section>
  );
}
