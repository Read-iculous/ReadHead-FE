/**
 * BYOK vault section (§4.3, FE-38) — keys are fetched SEPARATELY from
 * `/api-keys` (never part of /sync). Save validates ATOMICALLY on the BE
 * (`400 KEY_VALIDATION_FAILED` keeps the old key and the form values);
 * `502 UPSTREAM_AI_ERROR` is "temporarily unreachable" — the key is NOT
 * marked invalid. The "Test Key" button probes via `POST /api-keys/test`
 * without saving anything (BE-34). Stale keys (`last_validated_at` null or
 * older than 30 days) get a badge + Re-validate action. Deleting the default
 * provider warns that the default resets to "None" (streams then fail
 * `400 NO_ACTIVE_API_KEY`).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import type { Provider } from "@/shared/types/api";
import type { ApiKeyMeta } from "@/shared/types/settings";
import {
  createApiKey,
  deleteApiKey,
  fetchApiKeys,
  testApiKey,
  validateApiKey,
} from "@/web/services/webPortalService";

/** FE-26/§4.3 — the three built-in providers + custom (BE-35). */
const PROVIDERS: Array<{ value: Provider; label: string }> = [
  { value: "gemini", label: "Google Gemini" },
  { value: "openai", label: "OpenAI" },
  { value: "claude", label: "Anthropic Claude" },
  { value: "custom", label: "Custom (OpenAI-compatible)" },
];

const STALE_DAYS = 30;

export function isStaleKey(meta: ApiKeyMeta): boolean {
  if (!meta.last_validated_at) return true;
  const ageDays = (Date.now() - new Date(meta.last_validated_at).getTime()) / 86_400_000;
  return ageDays > STALE_DAYS;
}

function providerLabel(provider: string): string {
  return PROVIDERS.find((p) => p.value === provider)?.label ?? provider;
}

export function ByokSection(): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keysQuery = useQuery({ queryKey: ["web", "api-keys"], queryFn: fetchApiKeys });

  // Add-key form state — values are KEPT on failure (inline error below).
  const [provider, setProvider] = useState<Provider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [makeActive, setMakeActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState<null | (() => void)>(null);
  const [confirmDelete, setConfirmDelete] = useState<ApiKeyMeta | null>(null);
  // §10.8: the validate/test pings share a dedicated rate bucket. A 429 from
  // either button starts a shared countdown that disables both surfaces.
  const [cooldown, setCooldown] = useState<number | null>(null);
  // F03-C10 (owner decision 2026-12-14): switching provider after an error
  // refocuses the key field.
  const keyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown === null) return;
    const timer = setTimeout(() => {
      setCooldown((s) => (s !== null && s > 1 ? s - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  /** 429 on a validate/test ping → shared disable + "thử lại sau Xs" note. */
  const applyRateLimit = (error: unknown, fallbackNote: string): boolean => {
    if (error instanceof ApiError && error.status === 429) {
      const seconds = error.retryAfter ?? 60;
      setCooldown(seconds);
      setTestNote(t("web.settings.rateLimited", { seconds }));
      return true;
    }
    setTestNote(fallbackNote);
    return false;
  };

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["web", "api-keys"] });
  };

  const save = useMutation({
    mutationFn: () =>
      createApiKey({
        provider,
        api_key: apiKey.trim(),
        base_url: provider === "custom" ? baseUrl.trim() || undefined : undefined,
        model: model.trim() || undefined,
        set_active: makeActive,
      }),
    onSuccess: () => {
      setApiKey("");
      setBaseUrl("");
      setModel("");
      setFormError(null);
      invalidate();
      toast({ title: t("web.settings.keySaved"), description: t("web.settings.keySavedNote") });
    },
    onError: (error) => {
      // 400 KEY_VALIDATION_FAILED → inline, form values preserved; the OLD
      // key stays in the vault (atomic replace on the BE).
      if (error instanceof ApiError && error.status === 400 && error.code === "KEY_VALIDATION_FAILED") {
        setFormError(t("web.settings.keyInvalid"));
        return;
      }
      if (error instanceof ApiError && error.status === 502) {
        setFormError(t("web.settings.providerUnreachableSave"));
        return;
      }
      setFormError(error instanceof ApiError ? error.message || error.code : t("web.settings.keySaveFailed"));
    },
  });

  const probe = useMutation({
    mutationFn: () =>
      testApiKey({
        provider,
        api_key: apiKey.trim(),
        base_url: provider === "custom" ? baseUrl.trim() || undefined : undefined,
        model: model.trim() || undefined,
      }),
    onSuccess: (result) => {
      setTestNote(result.valid ? t("web.settings.probeValid", { message: result.message }) : t("web.settings.probeInvalid", { message: result.message }));
    },
    onError: (error) => {
      if (applyRateLimit(error, "")) return;
      setTestNote(
        error instanceof ApiError && error.status === 502
          ? t("web.settings.providerUnreachable")
          : t("web.settings.probeFailed"),
      );
    },
  });

  const revalidate = useMutation({
    mutationFn: (meta: ApiKeyMeta) => validateApiKey(meta.provider as Provider),
    onSuccess: () => {
      invalidate();
      toast({ title: t("web.settings.keyRevalidated") });
    },
    onError: (error) => {
      if (applyRateLimit(error, "")) return;
      if (error instanceof ApiError && error.status === 400 && error.code === "KEY_VALIDATION_FAILED") {
        // Provider revoked the stored key — keep the stale badge and tell the
        // user to replace the key (F03-C5).
        invalidate();
        toast({
          title: t("web.settings.keyRejectedTitle"),
          description: t("web.settings.keyRejectedNote"),
          variant: "destructive",
        });
        return;
      }
      toast({ title: t("web.settings.keyRevalidateFailed"), variant: "destructive" });
    },
  });

  const remove = useMutation({
    mutationFn: (meta: ApiKeyMeta) => deleteApiKey(meta.provider as Provider),
    onSuccess: () => {
      setConfirmDelete(null);
      invalidate();
      toast({ title: t("web.settings.keyDeleted"), description: t("web.settings.keyDeletedNote") });
    },
    onError: (error) => {
      setConfirmDelete(null);
      if (error instanceof ApiError && error.status === 404) {
        // Machine B deleting a key already removed on machine A: refetch so
        // the stale row disappears, message stays gentle (F04-C3).
        invalidate();
        toast({ title: t("web.settings.keyAlreadyGone") });
        return;
      }
      toast({ title: t("web.settings.keyDeleteFailed"), variant: "destructive" });
    },
  });

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    setFormError(null);
    setTestNote(null);
    if (!apiKey.trim()) {
      setFormError(t("web.settings.enterKey"));
      return;
    }
    if (provider === "custom" && !baseUrl.trim()) {
      setFormError(t("web.settings.customNeedsBaseUrl"));
      return;
    }
    if (provider === "custom" && !model.trim()) {
      // BE-33: the custom endpoint probe needs a model; without it the schema's
      // custom_requirements validator rejects the save with a generic 422 —
      // say so HERE instead (validation F02-C10).
      setFormError(t("web.settings.customNeedsModel"));
      return;
    }
    // Overwrite confirm: a key for this provider already exists. The stored
    // value IS a function, so it must go through an updater wrapper — passing
    // it directly makes React invoke it as a state updater: the side effects
    // fire immediately (twice under StrictMode) and the dialog never opens
    // (validation F02-C5, 2026-12-12).
    const existing = keysQuery.data?.find((meta) => meta.provider === provider);
    const run = (): void => {
      setConfirmOverwrite(null);
      save.mutate();
    };
    if (existing) setConfirmOverwrite(() => run);
    else run();
  }

  if (keysQuery.isLoading) {
    return (
      <section className="space-y-3" aria-label={t("web.settings.apiKeysAria")}>
        <Skeleton className="h-6 w-52" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-40 w-full" />
      </section>
    );
  }

  const keys = keysQuery.data ?? [];

  return (
    <section className="space-y-4" aria-label={t("web.settings.apiKeysAria")} data-rh-byok>
      <div>
        <h3 className="text-base font-semibold">{t("web.settings.byokHeading")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("web.settings.byokNote")}
        </p>
      </div>

      {/* Saved keys */}
      {keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("web.settings.noKeys")}</p>
      ) : (
        <ul className="space-y-2">
          {keys.map((meta) => (
            <li
              key={meta.id}
              className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
              data-rh-key-row={meta.provider}
            >
              <span className="font-medium">{providerLabel(meta.provider)}</span>
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{meta.key_hint}</code>
              {meta.is_active ? <Badge>{t("web.settings.keyActive")}</Badge> : null}
              {meta.base_url ? <span className="text-xs text-muted-foreground">{meta.base_url}</span> : null}
              {isStaleKey(meta) ? (
                <>
                  <Badge variant="outline">{t("web.settings.keyStale")}</Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={revalidate.isPending || cooldown !== null}
                    onClick={() => revalidate.mutate(meta)}
                  >
                    {cooldown !== null ? t("web.settings.retryIn", { seconds: cooldown }) : t("web.settings.revalidate")}
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-destructive"
                onClick={() => setConfirmDelete(meta)}
              >
                {t("web.settings.delete")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {/* Add / replace key */}
      <form className="space-y-3 rounded-md border p-4" onSubmit={onSubmit} noValidate>
        <h4 className="text-sm font-semibold">{t("web.settings.addKeyHeading")}</h4>
        <label className="block text-sm">
          {t("web.settings.providerLabel")}
          <select
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={provider}
            onChange={(e) => {
              // F03-C10: a stale error belongs to the OLD provider — clear it
              // and refocus the key field. The typed key is KEPT (still a
              // valid secret for the newly selected provider).
              setFormError(null);
              setProvider(e.target.value as Provider);
              requestAnimationFrame(() => keyInputRef.current?.focus());
            }}
          >
            {PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          {t("web.settings.apiKeyLabel")}
          <input
            type="password"
            ref={keyInputRef}
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            autoComplete="off"
          />
        </label>
        {provider === "custom" ? (
          <label className="block text-sm">
            {t("web.settings.baseUrlLabel")}
            <input
              type="url"
              placeholder="https://…/v1"
              className="mt-1 w-full rounded-md border bg-background p-2"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </label>
        ) : null}
        <label className="block text-sm">
          {t("web.settings.modelLabel")}
          <input
            type="text"
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
          <span className="mt-1 block text-xs text-muted-foreground">
            {t("web.settings.modelHint")}
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={makeActive} onChange={(e) => setMakeActive(e.target.checked)} />
          {t("web.settings.makeDefault")}
        </label>
        {formError ? (
          <p className="text-sm text-destructive" role="alert">
            {formError}
          </p>
        ) : null}
        {testNote ? <p className="text-xs text-muted-foreground">{testNote}</p> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? t("web.settings.saving") : t("web.settings.saveKey")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={probe.isPending || !apiKey.trim() || cooldown !== null}
            onClick={() => probe.mutate()}
          >
            {probe.isPending
              ? t("web.settings.testing")
              : cooldown !== null
                ? t("web.settings.retryIn", { seconds: cooldown })
                : t("web.settings.testKey")}
          </Button>
        </div>
      </form>

      {/* Overwrite confirm */}
      <Dialog open={confirmOverwrite !== null} onOpenChange={(open) => !open && setConfirmOverwrite(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.overwriteTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.overwriteBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOverwrite(null)}>
              {t("web.settings.cancel")}
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                // Capture-and-clear BEFORE running: a second rapid click must
                // be a no-op (F02-C14 double-submit) even before `save.isPending`
                // re-renders the button disabled.
                const proceed = confirmOverwrite;
                setConfirmOverwrite(null);
                proceed?.();
              }}
            >
              {t("web.settings.overwriteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm — warn when the provider is the active/default one */}
      <Dialog open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.deleteKeyTitle", { provider: confirmDelete ? providerLabel(confirmDelete.provider) : "" })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {confirmDelete?.is_active
              ? t("web.settings.deleteActiveKeyBody")
              : t("web.settings.deleteKeyBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              {t("web.settings.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => confirmDelete && remove.mutate(confirmDelete)}>
              {t("web.settings.deleteKeyConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
