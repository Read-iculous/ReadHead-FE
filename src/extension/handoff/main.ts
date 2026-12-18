/**
 * FE-37 handoff fallback page (Spec v2 §2.6).
 *
 * `chrome-extension://<id>/src/extension/handoff/index.html#access=…&refresh=…&expires_in=…`
 * — opened ONLY by the Web Portal (manifest `web_accessible_resources`
 * restricts it to the portal origin) when `externally_connectable`
 * messaging could not be delivered. The page reads the fragment (it never
 * reaches any server), applies the same handoff pipeline as the background
 * receiver (`extensionTokenStore.applyHandoff`: access in-memory, refresh
 * into `chrome.storage.local`, verify `GET /users/me`), broadcasts
 * `AUTH_HANDOFF_COMPLETED` to the surfaces and CLOSES the tab.
 *
 * SECURITY: token values are never logged; the fragment is consumed once.
 */
import { applyHandoff } from "@/shared/services/extensionTokenStore";
import { hydrateI18nLanguage, translate } from "@/shared/i18n";
import "@/shared/styles/globals.css";

type Root = HTMLElement;

function setText(root: Root, text: string): void {
  root.textContent = text;
}

async function closeTab(): Promise<void> {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab) {
      await chrome.tabs.remove(tab.id ?? chrome.tabs.TAB_ID_NONE);
      return;
    }
  } catch {
    // fall through to window.close
  }
  window.close();
}

/**
 * Broadcast `AUTH_HANDOFF_COMPLETED` to the other extension contexts
 * (promise-wrapped so callback-style test harnesses stay safe; delivery
 * failure is never an error — the wizard resumes from persisted state).
 */
function broadcastHandoffComplete(userId: string): void {
  try {
    void Promise.resolve(
      chrome.runtime.sendMessage({ type: "AUTH_HANDOFF_COMPLETED", user_id: userId }),
    ).catch(() => undefined);
  } catch {
    // no surfaces to notify
  }
}

async function run(root: Root): Promise<void> {
  const fragment = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const params = new URLSearchParams(fragment);
  const access = params.get("access");
  const refresh = params.get("refresh");
  const expiresIn = Number(params.get("expires_in") ?? "");

  if (!access || !refresh) {
    setText(root, translate("extension.handoff.missing"));
    return;
  }

  try {
    const user = await applyHandoff({
      type: "READHEAD_TOKEN_HANDOFF",
      access_token: access,
      refresh_token: refresh,
      expires_in: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    });
    void broadcastHandoffComplete(user.id);
    setText(root, translate("extension.handoff.connected"));
    window.setTimeout(() => void closeTab(), 1200);
  } catch {
    setText(
      root,
      translate("extension.handoff.failed"),
    );
  }
}

const root = document.getElementById("root");
if (root) {
  setText(root, translate("extension.handoff.connecting"));
  // Follow the chosen UI language (cache-first) before the result text lands.
  void hydrateI18nLanguage()
    .catch(() => undefined)
    .then(() => {
      setText(root, translate("extension.handoff.connecting"));
      return run(root);
    });
}
