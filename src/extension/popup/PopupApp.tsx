import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Power } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  getMasterEnabled,
  setMasterEnabled,
  subscribeMasterEnabled,
} from "@/shared/services/masterSwitch";
import { isPortalConfigured, portalUrl, WEB_PORTAL_URL } from "@/shared/services/config";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";

/**
 * Extension Action Popup — Spec v2 §2 / FE-41 (replaces the FE-15 popup
 * scope by owner decision). EXACTLY two interactive components:
 *   1. the device-local master switch (works offline, chrome.storage.local);
 *   2. the "Đi tới trang chủ" button opening the Web Portal in a new tab.
 * Nothing else: no toggles, no sync status, no usage badge, no panel opener.
 *
 * The initial read is local-first — a tiny skeleton renders until it
 * resolves so the switch never flashes a misleading default.
 * FE-30: all strings resolve through the shared i18next instance and
 * re-render reactively on a `ui_language` change (I18nBridge watcher).
 */
export function PopupApp() {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    // F16-C2 (BE-37): the popup is an extension surface too — hydrate the
    // settings store (cache-first) so SettingsThemeSync can follow the
    // account `ui_theme`. No extra UI; the popup stays two components.
    void useSettingsStore.getState().hydrate().catch(() => undefined);
    let cancelled = false;
    void getMasterEnabled().then((value) => {
      if (cancelled) return;
      setEnabled(value);
      setReady(true);
    });
    const unsubscribe = subscribeMasterEnabled((value) => {
      if (!cancelled) setEnabled(value);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleToggle = useCallback(() => {
    const next = !enabled;
    setEnabled(next); // optimistic — the switch must feel instant, works offline
    void setMasterEnabled(next).catch(() => undefined);
  }, [enabled]);

  const openPortal = useCallback(() => {
    // F03-C7 (owner decision 2026-12-14): an existing portal tab (same
    // origin) is FOCUSED — not duplicated — so the popup never sprawls
    // portal tabs. No tab (or non-extension context) → new tab as before.
    if (typeof chrome !== "undefined" && chrome.tabs?.query) {
      void (async () => {
        const existing = await chrome.tabs
          .query({ url: `${WEB_PORTAL_URL}/*` })
          .catch(() => [] as chrome.tabs.Tab[]);
        const tab = existing[0];
        if (tab?.id !== undefined) {
          await chrome.tabs.update(tab.id, { active: true }).catch(() => undefined);
          if (tab.windowId !== undefined) {
            await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
          }
          return;
        }
        window.open(portalUrl("/"), "_blank", "noopener");
      })();
      return;
    }
    window.open(portalUrl("/"), "_blank", "noopener");
  }, []);

  if (!ready) {
    return (
      <main data-rh-popup="" style={{ width: 280, padding: 16 }}>
        <div
          data-rh-popup-skeleton=""
          aria-busy="true"
          style={{ height: 40, borderRadius: 10, backgroundColor: "#e2e8f0" }}
        />
      </main>
    );
  }

  return (
    <main
      data-rh-popup=""
      style={{ width: 280, padding: 16, fontFamily: "system-ui, sans-serif", color: "#0f172a" }}
    >
      <p
        style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700, letterSpacing: 0.2 }}
        data-rh-popup-brand=""
      >
        ReadHead
      </p>

      {/* 1/2 — device-local master switch */}
      <button
        type="button"
        data-rh-popup-master=""
        data-enabled={enabled || undefined}
        aria-pressed={enabled}
        onClick={handleToggle}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          padding: "10px 12px",
          borderRadius: 10,
          border: "1px solid",
          borderColor: enabled ? "#86efac" : "#e2e8f0",
          backgroundColor: enabled ? "#f0fdf4" : "#f8fafc",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <Power
          size={16}
          aria-hidden
          style={{ color: enabled ? "#16a34a" : "#94a3b8", flexShrink: 0 }}
        />
        <span style={{ flex: 1 }}>
          <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>
            {enabled
              ? t("extension.popup.masterOn", { defaultValue: "Đang bật" })
              : t("extension.popup.masterOff", { defaultValue: "Đang tắt" })}
          </span>
          <span style={{ display: "block", fontSize: 11, color: "#64748b" }}>
            {t("extension.popup.masterSubline", { defaultValue: "ReadHead trên máy này" })}
          </span>
        </span>
      </button>

      {/* 2/2 — home portal button (F03-C3: disabled when the build carries
          no portal origin — never open a wrong fallback page) */}
      <button
        type="button"
        data-rh-popup-home=""
        data-portal-configured={isPortalConfigured() || undefined}
        onClick={isPortalConfigured() ? openPortal : undefined}
        disabled={!isPortalConfigured()}
        aria-disabled={!isPortalConfigured()}
        title={
          isPortalConfigured()
            ? undefined
            : t("extension.popup.portalNotConfigured", {
                defaultValue: "Build chưa cấu hình địa chỉ trang chủ",
              })
        }
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          width: "100%",
          marginTop: 8,
          padding: "10px 12px",
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          backgroundColor: "#ffffff",
          fontSize: 13,
          fontWeight: 600,
          cursor: isPortalConfigured() ? "pointer" : "not-allowed",
          opacity: isPortalConfigured() ? 1 : 0.55,
        }}
      >
        <ExternalLink size={14} aria-hidden style={{ color: "#4f46e5", flexShrink: 0 }} />
        {t("extension.popup.goToPortal", { defaultValue: "Đi tới trang chủ" })}
      </button>
    </main>
  );
}
