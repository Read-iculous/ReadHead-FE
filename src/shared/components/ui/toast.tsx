import * as ToastPrimitive from "@radix-ui/react-toast";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";
import { cn } from "@/shared/lib/utils";
import { dismissToast, useRhToasts } from "./use-toast";

type ToastVariant = "default" | "success" | "destructive";

const Toast = forwardRef<
  ElementRef<typeof ToastPrimitive.Root>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Root> & { variant?: ToastVariant }
>(({ className, variant = "default", ...props }, ref) => (
  <ToastPrimitive.Root
    ref={ref}
    className={cn(
      "group pointer-events-auto relative flex w-full items-start gap-2 rounded-md border border-border bg-popover p-3 pr-8 text-popover-foreground shadow-lg",
      "animate-rh-toast-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      "data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=end]:opacity-0",
      variant === "success" && "border-success/40",
      variant === "destructive" && "border-destructive/50",
      className,
    )}
    {...props}
  />
));
Toast.displayName = "Toast";

const ToastAction = forwardRef<
  ElementRef<typeof ToastPrimitive.Action>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Action
    ref={ref}
    className={cn(
      "inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className,
    )}
    {...props}
  />
));
ToastAction.displayName = "ToastAction";

const ToastClose = forwardRef<
  ElementRef<typeof ToastPrimitive.Close>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Close
    ref={ref}
    className={cn(
      "absolute right-2 top-2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className,
    )}
    aria-label="Close"
    {...props}
  >
    <X className="h-3.5 w-3.5" aria-hidden="true" />
  </ToastPrimitive.Close>
));
ToastClose.displayName = "ToastClose";

function ToastIcon({ variant }: { variant: ToastVariant }) {
  const cls = "mt-0.5 h-4 w-4 shrink-0";
  if (variant === "success") return <CheckCircle2 className={cn(cls, "text-success")} aria-hidden="true" />;
  if (variant === "destructive") return <AlertTriangle className={cn(cls, "text-destructive")} aria-hidden="true" />;
  return <Info className={cn(cls, "text-primary")} aria-hidden="true" />;
}

function ToastTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <ToastPrimitive.Title className={cn("text-sm font-medium", className)} {...props} />;
}

function ToastDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <ToastPrimitive.Description
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

/** Single toast viewport — mount once per surface (AppProvider mounts it). */
function Toaster({ className, ...props }: React.ComponentProps<typeof ToastPrimitive.Viewport>) {
  const toasts = useRhToasts();

  return (
    <ToastPrimitive.Provider swipeDirection="right">
      <div className="pointer-events-none fixed bottom-0 right-0 z-[60] flex w-full max-w-sm flex-col gap-2 p-4">
        <ToastPrimitive.Viewport
          className={cn("flex flex-col gap-2 outline-none", className)}
          {...props}
        >
          {toasts.map(({ id, title, description, variant, duration }) => (
            <Toast key={id} variant={variant} duration={duration} onOpenChange={(open) => {
              if (!open) dismissToast(id);
            }}>
              <ToastIcon variant={variant} />
              <div className="min-w-0 flex-1">
                <ToastTitle>{title}</ToastTitle>
                {description ? <ToastDescription>{description}</ToastDescription> : null}
              </div>
              <ToastClose />
            </Toast>
          ))}
        </ToastPrimitive.Viewport>
      </div>
    </ToastPrimitive.Provider>
  );
}

export { Toast, ToastAction, ToastClose, ToastIcon, ToastTitle, ToastDescription, Toaster };
export type { ToastVariant };
