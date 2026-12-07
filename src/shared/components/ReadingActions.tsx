import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { isExtension } from "@/shared/services/config";
import type { TabContext, Result } from "@/shared/types/messages";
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
  context?: TabContext | null;
  visible?: boolean;
  page?: PageContent;
  selection?: string;
  privateMode: boolean;
  onHighlights: () => void;
}
export function ReadingActions({
  sourceKey,
  context,
  visible = true,
  page,
  selection,
  privateMode,
  onHighlights,
}: ReadingActionsProps) {
  useInterfaceLanguage();
  const seconds = useRef<Record<string, number>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const refresh = useRefreshResources();
  useEffect(() => {
    if (!sourceKey || !page) return;
    const timer = setInterval(() => {
      if (!document.hidden && visible)
        seconds.current[sourceKey] = (seconds.current[sourceKey] || 0) + 1;
    }, 1000);
    return () => clearInterval(timer);
  }, [sourceKey, page, visible]);
  const record = useMutation({
    mutationFn: async () => {
      if (!page || !sourceKey)
        throw new Error(t("Hãy đọc trang trước khi lưu."));
      let elapsed = seconds.current[sourceKey] || 0;
      if (isExtension() && context) {
        const measured = (await chrome.tabs.sendMessage(
          context.tabId,
          { type: "READING_TIME" },
          { frameId: context.frameId || 0 },
        )) as Result<number>;
        if (measured?.ok) elapsed = measured.value;
      }
      const result = await api<Envelope<unknown>>("/reading/history", {
        method: "POST",
        json: {
          page_url: page.url,
          page_title: page.title,
          reading_time_seconds: Math.min(elapsed, 86400),
        },
      });
      return {
        key: sourceKey,
        accepted: result.data !== null,
        context,
        elapsed,
        pageUrl: page.url,
      };
    },
    onSuccess: async (value) => {
      if (value.accepted && isExtension() && value.context) {
        await chrome.tabs
          .sendMessage(
            value.context.tabId,
            {
              type: "CONSUME_READING_TIME",
              seconds: value.elapsed,
              pageUrl: value.pageUrl,
            },
            { frameId: value.context.frameId || 0 },
          )
          .catch(() => undefined);
      }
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
            {saved === sourceKey ? t("Đã lưu bài đọc") : t("Lưu bài đọc")}
          </Button>
        )}
        {selection && (
          <Button variant="ghost" size="small" onClick={onHighlights}>
            <Bookmark size={13} />
            {t("Lưu đoạn chọn")}
          </Button>
        )}
      </div>
      <ErrorNotice error={record.error} />
      {record.isSuccess && !record.data.accepted && (
        <p className="helper">
          {t(
            "Không ghi nhận bài này theo thiết lập riêng tư hoặc danh sách chặn.",
          )}
        </p>
      )}
    </>
  );
}
