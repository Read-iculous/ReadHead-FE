import { api, ApiError, currentIdentity } from "./apiClient";
import { dataScope, localRead, localWrite } from "./localData";
import type { Envelope, Settings } from "@/shared/types/api";
import { queueItems } from "./syncEngine";
export async function accountResource<T>(
  path: string,
  identity?: string,
): Promise<T> {
  const session = await currentIdentity();
  const scope = dataScope(session);
  let value: T;
  try {
    value = (await api<Envelope<T>>(path, { expectedIdentity: identity })).data;
    // Account metadata/settings only. Never call this for API key plaintext.
    await localWrite(scope, "account", path, value).catch(() => undefined);
  } catch (error) {
    if (
      error instanceof ApiError ||
      (error instanceof DOMException && error.name === "AbortError")
    )
      throw error;
    const cached = await localRead<T>(scope, "account", path);
    if (cached === undefined) throw error;
    value = cached;
  }
  if (path === "/users/me/settings") {
    const queued = (await queueItems()).find(
      (item) => item.value.mutation.entity_type === "settings",
    );
    if (queued)
      value = {
        ...value,
        ...(queued.value.mutation.payload as Partial<Settings>),
      };
  }
  return value;
}
