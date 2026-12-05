import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/services/apiClient";
import { useAuthStore } from "@/shared/stores/authStore";
import type { Envelope } from "@/shared/types/api";
import { isExtension } from "@/shared/services/config";

export function useResource<T>(path: string, enabled = true) {
  const identity = useAuthStore((state) => state.session?.identity);
  return useQuery({
    queryKey: ["resource", identity, path],
    queryFn: async ({ signal }) =>
      (await api<Envelope<T>>(path, { signal, expectedIdentity: identity }))
        .data,
    enabled: Boolean(identity) && enabled,
  });
}
export function useRefreshResources() {
  const client = useQueryClient();
  return async () => {
    if (isExtension())
      await chrome.storage.session.set({
        rh_library_revision: crypto.randomUUID(),
      });
    return client.invalidateQueries({ queryKey: ["resource"] });
  };
}
