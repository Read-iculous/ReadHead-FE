import { AlertTriangle, X } from "lucide-react";
import { forwardRef, useId, type HTMLAttributes } from "react";
import { cn } from "@/shared/lib/utils";

type ErrorBannerProps = HTMLAttributes<HTMLDivElement> & {
  title: string;
  description?: string;
  /** Show the dismiss button; wire onDismiss to remove it from the tree. */
  onDismiss?: () => void;
};

/**
 * Dismissible generic error surface — consumed by every per-surface error state,
 * including the catch-all unmapped-error banner (FE-12/FE-20). Color alone is not
 * the signal: an icon and text always accompany the red tone (WCAG 1.4.1).
 */
export const ErrorBanner = forwardRef<HTMLDivElement, ErrorBannerProps>(
  ({ title, description, onDismiss, className, children, ...props }, ref) => {
    const titleId = useId();
    const descriptionId = useId();

    return (
      <div
        ref={ref}
        role="alert"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          "flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-foreground",
          className,
        )}
        {...props}
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-sm font-medium">
            {title}
          </p>
          {description ? (
            <p id={descriptionId} className="mt-0.5 text-sm text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {/* Caller actions (Retry / deep-link vault / Copy …). Must be rendered
            EXPLICITLY: as a JSX child expression after the {...props} spread
            the transpiler emits `children:[…]` AFTER the spread, silently
            overwriting props.children — banners then lose every action button. */}
        {children}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  },
);
ErrorBanner.displayName = "ErrorBanner";
