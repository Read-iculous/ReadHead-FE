/**
 * Model selector (FE-11) — dropdown mapping the 3 canonical models to the
 * user's active BYOK keys (`GET /api-keys`, contract §5): gemini-3.5-flash-lite,
 * gpt-4o-mini, claude-3-5-sonnet. Switching updates the active provider
 * state for subsequent prompts immediately (useActiveModelStore).
 *
 * No-key warning (FE-11 edge case): selecting a provider whose key is
 * missing or inactive shows "Không có key <Provider> đang hoạt động…" with an
 * [Mở] deep link — Spec v2 has no Options page, BYOK lives on the Web
 * Portal /settings. Custom (OpenAI-compatible, BE-33) has NO canonical model
 * string — its option materializes from the ACTIVE key + the model string
 * already chosen on the portal (store selection / BE default, F-MODEL-1),
 * so a tested working custom model (e.g. GLM via token-api.fpt.ai) is
 * visible AND selectable here instead of provoking a false no-key warning.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import type { Provider } from "@/shared/types/api";
import type { ApiKeyMeta } from "@/shared/types/settings";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import { api } from "@/shared/services/apiClient";
import { isExtension, portalUrl } from "@/shared/services/config";
import { translate, useTranslation } from "@/shared/i18n";

export interface ModelOption {
  provider: Provider;
  model: string;
  label: string;
}

export const MODEL_CATALOG: ModelOption[] = [
  { provider: "gemini", model: "gemini-3.5-flash-lite", label: "Gemini" },
  { provider: "openai", model: "gpt-4o-mini", label: "OpenAI" },
  { provider: "claude", model: "claude-3-5-sonnet", label: "Claude" },
];

/** Pure option resolution — only providers with an ACTIVE key are offered. */
export function resolveModelOptions(keys: ApiKeyMeta[]): ModelOption[] {
  const active = new Set(keys.filter((key) => key.is_active).map((key) => key.provider));
  return MODEL_CATALOG.filter((option) => active.has(option.provider));
}

const PROVIDER_LABEL: Record<string, string> = {
  gemini: "Gemini",
  openai: "OpenAI",
  claude: "Claude",
  custom: "Custom",
};

export function ModelSelector() {
  const { t } = useTranslation();
  const authed = useAuthStore((state) => state.isAuthenticated);
  // A re-handoff re-mirrors the identity (account switch) — the key list
  // MUST reload for the new account, otherwise the dropdown keeps showing
  // the previous account's (possibly empty) keys.
  const identityUserId = useAuthStore((state) => state.identity?.userId ?? null);
  const { provider, model, setModel, hydrate } = useActiveModelStore();
  // F-MODEL-1 (owner report 14/12): the model typed on a BYOK key becomes the
  // BE default (`settings.default_provider`/`default_model`) — offer it in
  // the picker even when the static catalog doesn't know it, so the reader
  // can SEE and select it without a panel reboot.
  const serverDefaultProvider = useSettingsStore((s) => s.settings?.default_provider ?? null);
  const serverDefaultModel = useSettingsStore((s) => s.settings?.default_model ?? "");
  const [options, setOptions] = useState<ModelOption[] | null>(null); // null = loading
  /**
   * Providers with an ACTIVE key (BE-33/F-QUIZ-followup): the merge step must
   * key on real keys, not on the static catalog — `custom` has no catalog
   * entry yet owns a working key + model string (settings.default_model).
   */
  const [activeProviders, setActiveProviders] = useState<Set<string> | null>(null);
  const [failed, setFailed] = useState(false);
  // Mirror for the poll gate — avoids a stale closure inside the interval.
  const staleRef = useRef(true);
  useEffect(() => {
    staleRef.current =
      options === null ||
      failed ||
      // Custom-only accounts: catalog options stay empty but a key EXISTS —
      // the merged list is non-empty, so keep polling only when truly empty.
      (options.length === 0 && (activeProviders?.size ?? 0) === 0);
  }, [options, activeProviders, failed]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const keys = await api<ApiKeyMeta[]>("/api-keys");
        if (!cancelled) {
          setOptions(resolveModelOptions(keys));
          setActiveProviders(
            new Set(keys.filter((key) => key.is_active).map((key) => key.provider)),
          );
          setFailed(false);
        }
      } catch {
        if (!cancelled) setFailed(true); // BE down — selector degrades, never crashes
      }
    };
    void load();
    // BUG (owner validation 2026-12-13): this list was fetched EXACTLY once
    // per mount — a key added on the portal while the panel stayed open (the
    // side panel / chat bubble persist for the whole browsing session) never
    // appeared: the dropdown stayed frozen at "Chưa có key nào". Refetch when
    // the mirrored identity changes (re-handoff account switch), when the
    // panel becomes visible/focused again (portal used in another tab), and —
    // only while the list is empty or failed — on a poll (the portal may sit
    // in ANOTHER WINDOW, so no visibilitychange fires on the panel).
    const poll = window.setInterval(() => {
      if (!cancelled && staleRef.current) void load();
    }, 20_000);
    const onVisible = (): void => {
      if (!cancelled && document.visibilityState === "visible") {
        void load();
        // F-MODEL-1 (owner report 14/12): revalidate settings on focus too —
        // a key added on the portal mirrors a NEW default model, and an
        // already-open panel must pick it up (the sync engine only boot-pulls).
        void useSettingsStore.getState().hydrate();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [authed, identityUserId]);

  const selected = useMemo(
    () =>
      MODEL_CATALOG.find((option) => option.provider === provider && option.model === model) ?? {
        // The active model may come from the BE default (settings.default_model)
        // which is not in the static catalog — show it honestly instead of
        // silently falling back to a (possibly retired) catalog entry.
        provider,
        model,
        label: PROVIDER_LABEL[provider] ?? provider,
      },
    [provider, model],
  );
  // Merge into the offered options (model strings are unique keys):
  //   1. the store's current model — its provider has an active key but the
  //      model string may sit outside the static catalog;
  //   2. the BE default model (F-MODEL-1) — visible AND selectable.
  // A provider WITHOUT a key keeps the FE-11 warning path — never silently
  // offered here.
  const selectOptions = useMemo(() => {
    if (options === null || activeProviders === null) return null;
    const merged = [...options];
    const addIfNew = (optionProvider: Provider, optionModel: string, label: string): void => {
      if (!merged.some((option) => option.model === optionModel)) {
        merged.push({ provider: optionProvider, model: optionModel, label });
      }
    };
    // BE-33/F-MODEL-1: an active KEY is the gate — not a catalog presence.
    // Custom never sits in MODEL_CATALOG, but its working key + the chosen
    // model string (store selection or BE default) make it a real option.
    const hasActiveKey = (candidate: string): boolean => activeProviders.has(candidate);
    const providerOffered = hasActiveKey(provider);
    if (providerOffered) {
      addIfNew(provider, model, PROVIDER_LABEL[provider] ?? provider);
    }
    if (serverDefaultProvider && serverDefaultModel) {
      const defaultOffered = hasActiveKey(serverDefaultProvider);
      if (defaultOffered) {
        addIfNew(
          serverDefaultProvider,
          serverDefaultModel,
          translate("sidepanel.model.defaultSuffix", { provider: PROVIDER_LABEL[serverDefaultProvider] ?? serverDefaultProvider }),
        );
      }
    }
    return merged;
  }, [options, activeProviders, provider, model, serverDefaultProvider, serverDefaultModel]);
  const missingKey =
    selectOptions !== null && !selectOptions.some((option) => option.provider === selected.provider);

  if (!authed) {
    return (
      <span data-rh-model="signed-out" style={mutedStyle}>
        {t("sidepanel.model.connectFirst")}
      </span>
    );
  }

  return (
    <div data-rh-model="" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
        <select
          aria-label={t("sidepanel.model.select")}
          value={model}
          disabled={selectOptions !== null && selectOptions.length === 0}
          onChange={(event) => {
            // Look up the MERGED list (not the static catalog): the BE default
            // (F-MODEL-1) must be selectable even when the catalog doesn't
            // know the model string.
            const option = (selectOptions ?? []).find(
              (entry) => entry.model === event.target.value,
            );
            if (option) setModel(option.provider, option.model);
          }}
          style={{
            appearance: "none",
            padding: "6px 26px 6px 10px",
            borderRadius: 8,
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "hsl(var(--rh-card))",
            color: "hsl(var(--rh-foreground))",
            fontSize: 12,
            cursor: "pointer",
            // Narrow side panel: cap the closed select so long provider/model
            // strings cannot blow the header out (options list stays full).
            maxWidth: 150,
            minWidth: 0,
            textOverflow: "ellipsis",
          }}
        >
          {selectOptions === null ? (
            <option value={model}>{t("sidepanel.model.loading")}</option>
          ) : selectOptions.length === 0 ? (
            <option value={model}>{t("sidepanel.model.noKeys")}</option>
          ) : (
            selectOptions.map((option) => (
              <option key={option.model} value={option.model}>
                {option.label} · {option.model}
              </option>
            ))
          )}
        </select>
        <ChevronDown size={13} aria-hidden style={chevronStyle} />
      </div>

      {missingKey && selected && (
        <div
          data-rh-model-warning=""
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 8px",
            borderRadius: 8,
            backgroundColor: "hsl(var(--rh-muted))",
            color: "hsl(var(--rh-foreground))",
            fontSize: 11,
          }}
        >
          <TriangleAlert size={13} aria-hidden style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>
            {t("sidepanel.model.noActiveKey", { provider: PROVIDER_LABEL[selected.provider] ?? selected.provider })}
          </span>
          <button
            type="button"
            onClick={() => {
              if (!isExtension()) {
                window.open(portalUrl("/settings"), "_blank");
                return;
              }
              void chrome.tabs.create({ url: portalUrl("/settings") });
            }}
            style={openButtonStyle}
          >
            {t("sidepanel.model.open")}
          </button>
        </div>
      )}

      {failed && (
        <span data-rh-model-error="true" style={mutedStyle}>
          {t("sidepanel.model.loadFailed")}
        </span>
      )}
    </div>
  );
}

const chevronStyle: React.CSSProperties = {
  position: "absolute",
  right: 8,
  pointerEvents: "none",
  color: "hsl(var(--rh-muted-foreground))",
};

const openButtonStyle: React.CSSProperties = {
  padding: "2px 8px",
  borderRadius: 6,
  border: "1px solid hsl(var(--rh-border))",
  backgroundColor: "transparent",
  color: "hsl(var(--rh-foreground))",
  fontSize: 11,
  cursor: "pointer",
  flexShrink: 0,
};

const mutedStyle: React.CSSProperties = {
  fontSize: 11,
  color: "hsl(var(--rh-muted-foreground))",
};
