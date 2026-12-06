import { accountResource } from "@/shared/services/ownedResource";
import { submitSyncedMutation } from "@/shared/services/syncEngine";
import { api } from "@/shared/services/apiClient";
import { readSession } from "@/shared/services/session";
import {
  domainBlocked,
  hasSensitiveText,
} from "@/shared/services/readingPolicy";
import type { Envelope, Settings } from "@/shared/types/api";
import type { Result } from "@/shared/types/messages";
import type { Highlight, PageData } from "@/shared/types/api/library";
import {
  POWER_KEY,
  readExtensionEnabled,
} from "@/shared/services/extensionPower";
export interface ReadingPreferences {
  enabled: boolean;
  uiLanguage?: "vi" | "en";
  trackingEnabled?: boolean;
  accessibility: Settings["accessibility_profile"] | null;
  proactiveEnabled: boolean;
  dwellThreshold: number;
}
export interface ProactiveHint {
  has_suggestion: boolean;
  hint?: string;
  insight?: { domain_difficulty: string; suggested_action: string };
}
async function preferences(
  url: string,
  existing?: Settings,
  topUrl?: string,
): Promise<ReadingPreferences> {
  try {
    if (!(await readExtensionEnabled()))
      return {
        enabled: false,
        accessibility: null,
        proactiveEnabled: false,
        dwellThreshold: 45,
      };
    const data =
      existing || (await accountResource<Settings>("/users/me/settings"));
    const consent = await chrome.storage.session.get("rh_proactive_opt_in");
    const enabled =
      (await readExtensionEnabled()) &&
      !domainBlocked(url, data.blacklisted_domains) &&
      (!topUrl || !domainBlocked(topUrl, data.blacklisted_domains));
    return {
      enabled,
      uiLanguage: data.ui_language,
      trackingEnabled: enabled && !data.privacy_mode_enabled,
      accessibility: enabled ? data.accessibility_profile : null,
      proactiveEnabled:
        enabled &&
        data.proactive_assistance_enabled &&
        consent.rh_proactive_opt_in === true &&
        !data.privacy_mode_enabled,
      dwellThreshold: { low: 45, medium: 25, high: 15 }[
        data.proactive_sensitivity
      ],
    };
  } catch {
    return {
      enabled: false,
      accessibility: null,
      proactiveEnabled: false,
      dwellThreshold: 45,
    };
  }
}
const attempts = new Map<number, number>();
chrome.tabs.onRemoved.addListener((id) => attempts.delete(id));
chrome.runtime.onMessage.addListener(
  (message: unknown, sender, respond: (value: Result<unknown>) => void) => {
    if (
      !message ||
      typeof message !== "object" ||
      !("type" in message) ||
      sender.id !== chrome.runtime.id ||
      !Number.isInteger(sender.frameId) ||
      sender.tab?.id === undefined ||
      !/^https?:\/\//.test(sender.url || "")
    )
      return false;
    const tabId = sender.tab.id;
    const url = sender.url!;
    if (message.type === "READING_PREFERENCES") {
      void preferences(url, undefined, sender.tab?.url).then((value) =>
        respond({ ok: true, value }),
      );
      return true;
    }
    if (message.type === "READ_PAGE_HIGHLIGHTS") {
      void (async () => {
        const prefs = await preferences(url, undefined, sender.tab?.url);
        if (!prefs.enabled) return [];
        const records: Highlight[] = [];
        for (let page = 1; page <= 2; page += 1) {
          const result = await api<Envelope<PageData<Highlight>>>(
            `/reading/highlights?page=${page}&page_size=100&page_url=${encodeURIComponent(url)}`,
          );
          records.push(...result.data.items);
          if (page >= result.data.total_pages) break;
        }
        return records
          .filter((item) => !item.is_deleted)
          .map(({ id, highlighted_text, color, user_note, version }) => ({
            id,
            highlighted_text,
            color,
            user_note,
            version,
          }));
      })()
        .then((value) => respond({ ok: true, value }))
        .catch(() => respond({ ok: true, value: [] }));
      return true;
    }
    if (
      message.type === "EDIT_PAGE_HIGHLIGHT" &&
      "id" in message &&
      typeof message.id === "string" &&
      "version" in message &&
      Number.isInteger(message.version) &&
      "note" in message &&
      typeof message.note === "string" &&
      message.note.length <= 10000 &&
      "color" in message &&
      ["yellow", "green", "blue", "pink"].includes(String(message.color)) &&
      "remove" in message &&
      typeof message.remove === "boolean"
    ) {
      void (async () => {
        const prefs = await preferences(url, undefined, sender.tab?.url);
        if (!prefs.enabled) throw new Error("Trang bị chặn.");
        const result = await api<Envelope<PageData<Highlight>>>(
          `/reading/highlights?page_size=100&page_url=${encodeURIComponent(url)}`,
        );
        let records = result.data.items;
        if (result.data.total_pages > 1)
          records = records.concat(
            (
              await api<Envelope<PageData<Highlight>>>(
                `/reading/highlights?page=2&page_size=100&page_url=${encodeURIComponent(url)}`,
              )
            ).data.items,
          );
        const mark = records.find(
          (item) =>
            item.id === message.id && item.page_url === url && !item.is_deleted,
        );
        if (!mark) throw new Error("Ghi chú không còn trên trang.");
        await submitSyncedMutation({
          entity_type: "highlight",
          entity_id: mark.id,
          base_version: Number(message.version),
          action: message.remove ? "delete" : "update",
          payload: message.remove
            ? {}
            : { user_note: message.note, color: message.color },
        });
      })()
        .then(() => respond({ ok: true, value: null }))
        .catch((error) =>
          respond({
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : "Không lưu được ghi chú.",
          }),
        );
      return true;
    }
    if (
      message.type === "PROACTIVE_CHECK" &&
      "paragraph" in message &&
      typeof message.paragraph === "string" &&
      message.paragraph.length >= 80 &&
      message.paragraph.length <= 20000 &&
      "dwell" in message &&
      Number.isInteger(message.dwell) &&
      Number(message.dwell) <= 3600
    ) {
      const paragraph = message.paragraph;
      const dwell = Number(message.dwell);
      void (async () => {
        const session = await readSession();
        if (!session) return { has_suggestion: false };
        const tab = await chrome.tabs.get(tabId);
        const prefs = await preferences(url, undefined, sender.tab?.url);
        if (
          !tab.active ||
          (sender.frameId === 0 && tab.url !== url) ||
          !prefs.proactiveEnabled ||
          dwell < prefs.dwellThreshold ||
          hasSensitiveText(paragraph) ||
          Date.now() - (attempts.get(tabId) || 0) < 300000
        )
          return { has_suggestion: false };
        attempts.set(tabId, Date.now());
        return (
          await api<Envelope<ProactiveHint>>("/ai/proactive-suggest", {
            method: "POST",
            expectedIdentity: session.identity,
            json: {
              page_url: url,
              paragraph_text: paragraph,
              dwell_time_seconds: dwell,
            },
          })
        ).data;
      })()
        .then((value) => respond({ ok: true, value }))
        .catch(() => respond({ ok: true, value: { has_suggestion: false } }));
      return true;
    }
    if (
      message.type === "RECORD_READING_TIME" &&
      sender.frameId === 0 &&
      "pageUrl" in message &&
      message.pageUrl === url &&
      "seconds" in message &&
      Number.isInteger(message.seconds) &&
      Number(message.seconds) >= 10 &&
      Number(message.seconds) <= 86400 &&
      "title" in message &&
      typeof message.title === "string" &&
      message.title.length <= 500 &&
      "id" in message &&
      typeof message.id === "string" &&
      /^[0-9a-f-]{36}$/.test(message.id)
    ) {
      void (async () => {
        const prefs = await preferences(url, undefined, sender.tab?.url);
        if (!prefs.trackingEnabled) return;
        const key = `rh_visit_${message.id}`;
        if ((await chrome.storage.session.get(key))[key]) return;
        await chrome.storage.session.set({ [key]: Date.now() });
        await api("/reading/history", {
          method: "POST",
          json: {
            page_url: url,
            page_title: message.title,
            reading_time_seconds: message.seconds,
          },
        });
      })()
        .then(() => respond({ ok: true, value: null }))
        .catch(() =>
          respond({ ok: false, error: "Không lưu được thời gian đọc." }),
        );
      return true;
    }
    if (message.type === "PROACTIVE_DISMISS") {
      void api("/ai/proactive/dismiss", {
        method: "POST",
        json: { page_url: url },
      })
        .then(() => respond({ ok: true, value: null }))
        .catch(() => respond({ ok: true, value: null }));
      return true;
    }
    return false;
  },
);
chrome.storage.onChanged.addListener((changes, area) => {
  if (
    !(
      (area === "session" &&
        (changes.rh_account_revision ||
          changes.readhead_user_session ||
          changes.rh_library_revision)) ||
      (area === "local" &&
        (changes[POWER_KEY] || changes.readhead_user_session))
    )
  )
    return;
  if (changes.readhead_user_session) attempts.clear();
  void (async () => {
    const tabs = await chrome.tabs.query({});
    return Promise.allSettled(
      tabs
        .filter(
          (tab) => tab.id !== undefined && /^https?:\/\//.test(tab.url || ""),
        )
        .map(async (tab) => {
          await chrome.tabs.sendMessage(tab.id!, {
            type: "READING_PREFERENCES_CHANGED",
          });
        }),
    );
  })();
});
