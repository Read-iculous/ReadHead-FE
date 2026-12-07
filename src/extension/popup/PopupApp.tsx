import { useState } from "react";

/**
 * Popup scaffold placeholder (FE-01).
 * Spec v2 §7 target surface (master switch + "Đi tới trang chủ" button) is FE-41;
 * this only proves the React mount + build pipeline.
 */
export function PopupApp() {
  const [ping] = useState(() => ({ scaffold: "FE-01", ok: true }));

  return (
    <main
      style={{
        width: 320,
        padding: 16,
        fontFamily: "system-ui, sans-serif",
        color: "#1e1b4b",
      }}
    >
      <h1 style={{ fontSize: 16, margin: 0 }}>ReadHead</h1>
      <p style={{ fontSize: 13, color: "#475569" }}>
        Scaffold OK — {ping.scaffold} pipeline {ping.ok ? "active" : "failed"}.
        Popup UX lands in FE-41.
      </p>
    </main>
  );
}
