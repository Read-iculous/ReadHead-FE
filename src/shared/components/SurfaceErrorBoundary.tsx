import { translate as t } from "@/shared/i18n";
import { Component, type ReactNode } from "react";
import { Button } from "./ui/button";
export class SurfaceErrorBoundary extends Component<
  {
    children: ReactNode;
  },
  {
    failed: boolean;
  }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="empty-state" role="alert">
          <h2>{t("Không mở được giao diện này")}</h2>
          <p>
            {t(
              "Hãy tải lại ReadHead. Dữ liệu đã lưu trên tài khoản vẫn được giữ.",
            )}
          </p>
          <Button onClick={() => location.reload()}>
            {t("Tải lại ReadHead")}
          </Button>
        </main>
      );
    return this.props.children;
  }
}
