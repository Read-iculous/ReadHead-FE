import { cn } from "@/shared/lib/utils";

/**
 * Shimmer placeholder — the shared loading state for every surface
 * (Side Panel boot, Popup first-open, hydration gates, dashboard cards).
 */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-rh-shimmer rounded-md bg-[linear-gradient(110deg,var(--rh-muted)_8%,color-mix(in_srgb,hsl(var(--rh-background))_60%,hsl(var(--rh-muted)))_18%,var(--rh-muted)_33%)] bg-[length:200%_100%]",
        className,
      )}
      {...props}
    />
  );
}
