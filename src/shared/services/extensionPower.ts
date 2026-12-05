import { isExtension } from "./config";

export const POWER_KEY = "readhead_extension_enabled";
const listeners = new Set<(enabled: boolean) => void>();
let previewEnabled = true;
let cached: boolean | undefined = isExtension() ? undefined : true;
function publish(enabled: boolean) {
  cached = enabled;
  for (const listener of listeners) listener(enabled);
}
export async function readExtensionEnabled(): Promise<boolean> {
  const enabled = isExtension()
    ? (await chrome.storage.local.get(POWER_KEY))[POWER_KEY] !== false
    : previewEnabled;
  cached = enabled;
  return enabled;
}
export const cachedExtensionEnabled = () => cached === true;
export async function setExtensionEnabled(enabled: boolean) {
  if (isExtension()) {
    await chrome.storage.local.setAccessLevel({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    await chrome.storage.local.set({ [POWER_KEY]: enabled });
  } else previewEnabled = enabled;
  publish(enabled);
}
export function subscribeExtensionPower(listener: (enabled: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
if (isExtension()) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && POWER_KEY in changes)
      publish(changes[POWER_KEY].newValue !== false);
  });
  void readExtensionEnabled().catch(() => publish(false));
}
/** Cancel active AI requests when paused; never queue or replay them on resume. */
export async function activeRequest(signal?: AbortSignal | null) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const unsubscribe = subscribeExtensionPower((enabled) => {
    if (!enabled) abort();
  });
  const release = () => {
    unsubscribe();
    signal?.removeEventListener("abort", abort);
  };
  try {
    if (!(await readExtensionEnabled())) abort();
    controller.signal.throwIfAborted();
    return { signal: controller.signal, release };
  } catch (error) {
    release();
    throw error;
  }
}
