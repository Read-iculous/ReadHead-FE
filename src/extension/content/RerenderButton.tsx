/**
 * On-page Re-render pill (BE-38) — the ONLY trigger for the pretext Reader
 * overlay (owner decision 18/12: re-render never runs automatically; the
 * user presses the button per page).
 *
 * Mounted INSIDE the closed shadow overlay (`readhead-overlay-root`, ADR-03)
 * bottom-LEFT of the viewport — the proactive chip owns the bottom-right
 * corner, so the two never collide. Visible only while the settings master
 * switch (`rerender_enabled`) is ON and the extension gate is active; the
 * pill's pressed state mirrors the overlay's own lifecycle (activation is
 * asynchronous — the label flips to "Đang kết xuất…" while laying out).
 */
import { StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BookOpenText } from "lucide-react";
import { translate } from "@/shared/i18n";

export interface RerenderButtonProps {
  active: boolean;
  pending: boolean;
  onToggle: () => void;
}

export function RerenderButton({ active, pending, onToggle }: RerenderButtonProps): React.JSX.Element {
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onToggle(); // active → off (idempotent no-op otherwise)
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [onToggle]);

  const label = pending
    ? translate("extension.rerender.pending", { defaultValue: "Đang kết xuất…" })
    : active
      ? translate("extension.rerender.turnOff", { defaultValue: "Tắt re-render" })
      : translate("extension.rerender.turnOn", { defaultValue: "Re-render trang" });

  return (
    <button
      type="button"
      aria-label={translate("extension.rerender.aria", { defaultValue: "Re-render trang với cấu hình đã lưu" })}
      aria-pressed={active}
      disabled={pending}
      onClick={onToggle}
      className="pointer-events-auto fixed bottom-6 left-6 flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium shadow-lg transition-colors"
      style={{
        borderColor: "hsl(var(--rh-border))",
        backgroundColor: active ? "hsl(var(--rh-primary))" : "hsl(var(--rh-background))",
        color: active ? "hsl(var(--rh-primary-foreground))" : "hsl(var(--rh-foreground))",
      }}
      data-rh-rerender-button=""
      data-rh-rerender-active={active ? "true" : "false"}
    >
      <BookOpenText className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

export interface RerenderButtonController {
  /** Overlay lifecycle mirror — flips the label + pressed state. */
  setActive(active: boolean): void;
  /** While pending, the button disables itself (layout can take ~100ms). */
  setPending(pending: boolean): void;
  /** Master-switch + gate visibility (remains mounted while hidden). */
  setVisible(visible: boolean): void;
  isPending(): boolean;
}

export function mountRerenderButton(options: {
  shadow: ShadowRoot;
  onToggle: () => void;
}): RerenderButtonController {
  const { shadow, onToggle } = options;
  const container = shadow.ownerDocument.createElement("div");
  shadow.appendChild(container);
  const root: Root = createRoot(container);

  let active = false;
  let pending = false;
  let visible = false;

  const render = (): void => {
    root.render(
      <StrictMode>
        {(visible || active) && (
          <RerenderButton active={active} pending={pending} onToggle={onToggle} />
        )}
      </StrictMode>,
    );
  };

  render();
  return {
    setActive(next) {
      active = next;
      pending = false;
      render();
    },
    setPending(next) {
      pending = next;
      render();
    },
    setVisible(next) {
      visible = next;
      render();
    },
    isPending: () => pending,
  };
}
