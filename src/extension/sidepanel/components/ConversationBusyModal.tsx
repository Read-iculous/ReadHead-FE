/**
 * Conversation-busy modal (FE-12) — `409 CONVERSATION_BUSY`: the
 * conversation is streaming in another tab. No auto-retry (spec) — the
 * user waits, switches tabs, or starts a fresh conversation via Clear.
 */
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { useChatStore } from "@/shared/stores/useChatStore";

export function ConversationBusyModal() {
  const busyModal = useChatStore((state) => state.busyModal);
  const setBusyModal = useChatStore((state) => state.setBusyModal);

  return (
    <Dialog open={busyModal !== null} onOpenChange={(open) => !open && setBusyModal(null)}>
      <DialogContent data-rh-busy-modal="" className="max-w-[300px]">
        <DialogHeader>
          <DialogTitle className="text-sm">Hội thoại đang bận</DialogTitle>
          <DialogDescription className="text-xs">
            Hội thoại này đang stream trong tab khác. Hãy đợi hoàn tất hoặc chuyển sang tab đó.
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
