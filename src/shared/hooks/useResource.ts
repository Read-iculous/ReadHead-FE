import { projectQueued } from "@/shared/services/syncEngine";
import { dataScope, localRead, localWrite } from "@/shared/services/localData";
import { ApiError } from "@/shared/services/apiClient";
import type { Settings } from "@/shared/types/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/services/apiClient";
import { useAuthStore } from "@/shared/stores/authStore";
import type { Envelope } from "@/shared/types/api";
import { isExtension } from "@/shared/services/config";

export function useResource<T>(path: string, enabled = true) {
  const session = useAuthStore((state) => state.session);
  const identity = session?.identity;
  const client = useQueryClient();
  return useQuery({
    queryKey: ["resource", identity, path],
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const settings = client.getQueryData<Settings>(["settings", identity]);
      const cacheable =
        session &&
        settings?.privacy_mode_enabled === false &&
        !path.startsWith("/admin") &&
        !path.startsWith("/quiz/");
      try {
        const value = (
          await api<Envelope<T>>(path, { signal, expectedIdentity: identity })
        ).data;
        if (cacheable)
          await localWrite(dataScope(session), "cache", path, value).catch(
            () => undefined,
          );
        return projectQueued(value, path);
      } catch (error) {
        if (
          cacheable &&
          !(error instanceof ApiError) &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          const value = await localRead<T>(dataScope(session), "cache", path);
          if (value !== undefined) return projectQueued(value, path);
        }
        throw error;
      }
    },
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
