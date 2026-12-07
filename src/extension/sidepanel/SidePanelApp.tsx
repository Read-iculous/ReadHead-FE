/**
 * Side panel scaffold placeholder (FE-01).
 * Spec v2 replaces the old 4-tab side panel with in-page bubble + toast + session
 * chat (§C); the chat surface 2-mode work is FE-34. This only proves the mount.
 */
export function SidePanelApp() {
  return (
    <main
      style={{
        minHeight: "100vh",
        padding: 16,
        fontFamily: "system-ui, sans-serif",
        color: "#1e1b4b",
      }}
    >
      <h1 style={{ fontSize: 18, margin: "0 0 8px" }}>ReadHead Side Panel</h1>
      <p style={{ fontSize: 13, color: "#475569" }}>
        Scaffold OK — FE-01 build pipeline active. Chat surface lands in FE-34.
      </p>
    </main>
  );
}
