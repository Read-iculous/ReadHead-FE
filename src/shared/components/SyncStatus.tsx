import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { api, ApiError, currentIdentity } from "@/shared/services/apiClient";
import type { Envelope, Settings } from "@/shared/types/api";
import type { Conversation, Highlight } from "@/shared/types/api/library";
import { Button } from "./ui/button";
import { ErrorNotice } from "./ErrorNotice";
interface SyncPage {
  updated_conversations: Conversation[];
  updated_highlights: Highlight[];
  updated_settings: Settings | null;
  next_cursor: string;
  has_more: boolean;
  total_items_in_page: number;
}
export function SyncStatus() {
  const cursor = useRef<string | null>(null);
  const abort = useRef<AbortController>();
  const [processed, setProcessed] = useState(0);
  const client = useQueryClient();
  useEffect(() => () => abort.current?.abort(), []);
  const refresh = useMutation({
    mutationFn: async () => {
      const session = await currentIdentity();
      const controller = new AbortController();
      abort.current = controller;
      let next = cursor.current;
      let count = 0;
      let reset = false;
      setProcessed(0);
      for (let page = 0; page < 500; page += 1) {
        let result: Envelope<SyncPage>;
        try {
          result = await api<Envelope<SyncPage>>("/sync/pull", {
            method: "POST",
            json: { cursor: next, limit: 100 },
            signal: controller.signal,
            expectedIdentity: session.identity,
          });
        } catch (error) {
          if (error instanceof ApiError && error.status === 410 && !reset) {
            next = null;
            reset = true;
            count = 0;
            continue;
          }
          throw error;
        }
        count += result.data.total_items_in_page;
        setProcessed(count);
        next = result.data.next_cursor;
        if (!result.data.has_more) {
          cursor.current = next;
          return {
            count,
            time: new Date().toLocaleTimeString("vi", {
              hour: "2-digit",
              minute: "2-digit",
            }),
          };
        }
      }
      throw new Error("Dữ liệu quá lớn cho một lượt làm mới. Hãy thử lại sau.");
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["resource"] }),
        client.invalidateQueries({ queryKey: ["settings"] }),
        client.invalidateQueries({ queryKey: ["keys"] }),
      ]);
    },
  });
  return (
    <section className="settings-card">
      <div className="section-title">
        <RefreshCw size={20} />
        <div>
          <h2>Luôn bắt nhịp với dữ liệu của bạn</h2>
          <p>Lấy thay đổi hội thoại, ghi chú và thiết lập từ tài khoản.</p>
        </div>
      </div>
      <ErrorNotice error={refresh.error} />
      {refresh.isSuccess && (
        <p className="notice notice-success" role="status">
          <CheckCircle2 size={16} />
          Đã làm mới lúc {refresh.data.time} · {refresh.data.count} thay đổi.
        </p>
      )}
      <Button
        variant="outline"
        disabled={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        <RefreshCw
          size={15}
          className={refresh.isPending ? "animate-spin" : ""}
        />
        {refresh.isPending
          ? `Đang cập nhật · ${processed} mục`
          : "Làm mới dữ liệu"}
      </Button>
      <p className="helper mt-3">
        Cần kết nối để lưu thay đổi. Chỉnh sửa chưa lưu sẽ không tự gửi lại khi
        có mạng.
      </p>
    </section>
  );
}
