import { Power, Settings2 } from "lucide-react";
import type { useExtensionPower } from "@/shared/hooks/useExtensionPower";
import { openOptions } from "@/shared/services/extension";
import { Button } from "./ui/button";
import { ErrorNotice } from "./ErrorNotice";
type PowerState = ReturnType<typeof useExtensionPower>;
export function ExtensionPower({ power }: { power: PowerState }) {
  return (
    <div className={`extension-power ${power.enabled ? "is-on" : "is-off"}`}>
      <span className="power-symbol">
        <Power size={20} />
      </span>
      <label className="power-label" htmlFor="extension-power">
        <strong>
          {power.enabled ? "ReadHead đang bật" : "ReadHead đang tắt"}
        </strong>
        <small>
          {power.enabled
            ? "Sẵn sàng hỗ trợ bạn đọc"
            : "Tạm dừng hỗ trợ trên mọi trang"}
        </small>
      </label>
      <button
        id="extension-power"
        type="button"
        role="switch"
        aria-label="Bật/tắt ReadHead"
        aria-checked={power.enabled}
        disabled={!power.ready || power.busy}
        className="power-switch"
        onClick={() => void power.change(!power.enabled)}
      >
        <span />
      </button>
      <ErrorNotice error={power.error} />
    </div>
  );
}
export function PausedScreen({ power }: { power: PowerState }) {
  return (
    <main className="paused-screen">
      <span className="paused-icon">
        <Power size={32} strokeWidth={1.4} />
      </span>
      <p className="eyebrow">NGHỈ MỘT CHÚT CŨNG TỐT</p>
      <h1>ReadHead đang tạm tắt.</h1>
      <p>
        Menu nổi, gợi ý và kiểu chữ đã tạm dừng. Yêu cầu AI đang chạy được dừng;
        dữ liệu đã lưu vẫn được giữ.
      </p>
      <Button disabled={power.busy} onClick={() => void power.change(true)}>
        <Power size={15} />
        Bật lại ReadHead
      </Button>
      <Button variant="ghost" onClick={openOptions}>
        <Settings2 size={15} />
        Cài đặt
      </Button>
      <ErrorNotice error={power.error} />
    </main>
  );
}
