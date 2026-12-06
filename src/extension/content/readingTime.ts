let enabled = false;
let seconds = 0;
let url = location.href;
let lastActivity = Date.now();
let lastTick = performance.now();
for (const event of ["pointerdown", "scroll", "keydown", "focus"] as const)
  window.addEventListener(
    event,
    () => {
      lastActivity = Date.now();
    },
    { passive: true },
  );
export function setReadingTracker(value: boolean) {
  enabled = value;
  if (!value) seconds = 0;
}
export function readingSeconds() {
  return Math.min(86400, Math.floor(seconds));
}
function flush() {
  if (!enabled || seconds < 10 || window.top !== window) {
    seconds = 0;
    return;
  }
  const elapsed = readingSeconds();
  seconds = 0;
  void chrome.runtime
    .sendMessage({
      type: "RECORD_READING_TIME",
      pageUrl: url,
      title: document.title.slice(0, 500),
      seconds: elapsed,
      id: crypto.randomUUID(),
    })
    .catch(() => undefined);
}
setInterval(() => {
  const now = performance.now();
  const elapsed = Math.min((now - lastTick) / 1000, 2);
  lastTick = now;
  if (url !== location.href) {
    flush();
    url = location.href;
    lastActivity = Date.now();
  }
  if (
    enabled &&
    !document.hidden &&
    Date.now() - lastActivity < 45000 &&
    document.querySelector("article p, main p")
  )
    seconds += elapsed;
}, 1000);
window.addEventListener("pagehide", flush);

export function consumeReadingSeconds(value: number) {
  seconds = Math.max(0, seconds - Math.min(value, 86400));
}
