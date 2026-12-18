/**
 * Conversation-busy modal (FE-12) — `409 CONVERSATION_BUSY`: the
 * conversation is streaming in another tab. No auto-retry (spec) — the
 * user waits, switches tabs, or starts a fresh conversation via Clear.
 */
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { useChatStore } from "@/shared/stores/useChatStore";
import { useTranslation } from "@/shared/i18n";

export function ConversationBusyModal() {
  const { t } = useTranslation();
  const busyModal = useChatStore((state) => state.busyModal);
  const setBusyModal = useChatStore((state) => state.setBusyModal);

  return (
    <Dialog open={busyModal !== null} onOpenChange={(open) => !open && setBusyModal(null)}>
      <DialogContent data-rh-busy-modal="" className="max-w-[300px]">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("sidepanel.busy.title")}</DialogTitle>
          <DialogDescription className="text-xs">
            {t("sidepanel.busy.body")}
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
