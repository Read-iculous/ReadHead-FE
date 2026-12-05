import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bookmark, Check, Clock3 } from "lucide-react";
import { api } from "@/shared/services/apiClient";
import { useRefreshResources } from "@/shared/hooks/useResource";
import type { Envelope } from "@/shared/types/api";
import type { PageContent } from "@/shared/types/messages";
import { Button } from "./ui/button";
import { ErrorNotice } from "./ErrorNotice";
interface ReadingActionsProps {
  sourceKey: string | null;
  page?: PageContent;
  selection?: string;
  privateMode: boolean;
  onHighlights: () => void;
}
export function ReadingActions({
  sourceKey,
  page,
  selection,
  privateMode,
  onHighlights,
}: ReadingActionsProps) {
  const seconds = useRef<Record<string, number>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const refresh = useRefreshResources();
  useEffect(() => {
    if (!sourceKey || !page) return;
    const timer = setInterval(() => {
      if (!document.hidden)
        seconds.current[sourceKey] = (seconds.current[sourceKey] || 0) + 1;
    }, 1000);
    return () => clearInterval(timer);
  }, [sourceKey, page]);
  const record = useMutation({
    mutationFn: async () => {
      if (!page || !sourceKey) throw new Error("Hãy đọc trang trước khi lưu.");
      const result = await api<Envelope<unknown>>("/reading/history", {
        method: "POST",
        json: {
          page_url: page.url,
          page_title: page.title,
          reading_time_seconds: Math.min(
            seconds.current[sourceKey] || 0,
            86400,
          ),
        },
      });
      return { key: sourceKey, accepted: result.data !== null };
    },
    onSuccess: (value) => {
      setSaved(value.accepted ? value.key : null);
      return refresh();
    },
  });
  return (
    <>
      <div className="reading-actions">
        {page && (
          <Button
            variant="ghost"
            size="small"
            disabled={record.isPending || privateMode || saved === sourceKey}
            onClick={() => record.mutate()}
          >
            {saved === sourceKey ? <Check size={13} /> : <Clock3 size={13} />}
            {saved === sourceKey ? "Đã lưu bài đọc" : "Lưu bài đọc"}
          </Button>
        )}
        {selection && (
          <Button variant="ghost" size="small" onClick={onHighlights}>
            <Bookmark size={13} />
            Lưu đoạn chọn
          </Button>
        )}
      </div>
      <ErrorNotice error={record.error} />
      {record.isSuccess && !record.data.accepted && (
        <p className="helper">
          Không ghi nhận bài này theo thiết lập riêng tư hoặc danh sách chặn.
        </p>
      )}
    </>
  );
}
