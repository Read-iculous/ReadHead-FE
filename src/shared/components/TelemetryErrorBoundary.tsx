/**
 * FE-31 TelemetryErrorBoundary — the React error boundary hook feeding the
 * error-telemetry reporter (`tasks.md` FE-31). Render errors are recorded
 * as the fixed CLIENT_RENDER_ERROR code — the exception object is never
 * read (its message/stack may carry credentials/PII; anonymity Rule 05).
 *
 * Mounted once inside the shared `AppProvider` so every React surface
 * (Side Panel, Popup, Web Portal) reports render errors uniformly. With
 * the analytics flag off (default) or Privacy Mode ON the boundary still
 * catches, but the emit is a verified no-op.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "@/shared/services/errorTelemetry";

interface Props {
  children: ReactNode;
  /** Optional replacement UI shown after a caught render error. */
  fallback?: ReactNode;
  /** Injectable report sink (tests); defaults to the module reporter. */
  onReport?: (kind: "render") => void;
}

interface State {
  hasError: boolean;
}

export class TelemetryErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // Payload discipline: the error/info objects stay OUT of telemetry.
    (this.props.onReport ?? reportClientError)("render");
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}
