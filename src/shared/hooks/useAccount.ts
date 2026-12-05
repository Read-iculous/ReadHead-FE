import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { isExtension } from "@/shared/services/config";
import { api } from "@/shared/services/apiClient";
import { useAuthStore } from "@/shared/stores/authStore";
import type { ApiKeyMeta, Envelope, Settings, User } from "@/shared/types/api";
export function useAccount() {
  const session = useAuthStore((state) => state.session);
  const id = session?.identity;
  const client = useQueryClient();
  useEffect(() => {
    if (!isExtension()) return;
    const changed = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area === "session" && changes.rh_account_revision) {
        void client.invalidateQueries({ queryKey: ["keys", id] });
        void client.invalidateQueries({ queryKey: ["settings", id] });
      }
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, [client, id]);
  const user = useQuery({
    queryKey: ["user", id],
    queryFn: async () => (await api<Envelope<User>>("/users/me")).data,
    enabled: Boolean(id),
  });
  const settings = useQuery({
    queryKey: ["settings", id],
    queryFn: async () =>
      (await api<Envelope<Settings>>("/users/me/settings")).data,
    enabled: Boolean(id),
  });
  const keys = useQuery({
    queryKey: ["keys", id],
    queryFn: async () => (await api<Envelope<ApiKeyMeta[]>>("/api-keys")).data,
    enabled: Boolean(id),
  });
  return { user, settings, keys };
}
