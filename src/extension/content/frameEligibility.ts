/**
 * K5: which frames deserve the in-page stack.
 *
 * The content script is declared for every frame (`all_frames`) so reading
 * inside an embedded article still gets the selection menu. But a typical
 * page also carries ad slots, social widgets and tracking pixels as iframes;
 * mounting the shadow overlay, observers and React surfaces in each of them
 * costs memory and CPU for frames nobody reads in.
 *
 * Top frames always qualify. A subframe qualifies once its viewport is large
 * enough to hold readable text; a small frame waits (it may grow — lazy
 * embeds resize after load) and boots the moment it crosses the threshold.
 */

/** Smallest subframe viewport worth booting in (CSS px). */
export const MIN_FRAME_WIDTH = 320;
export const MIN_FRAME_HEIGHT = 200;

export function isTopFrame(win: Window = window): boolean {
  try {
    return win.top === win.self;
  } catch {
    return false; // access denied → certainly a subframe
  }
}

export function isFrameEligible(win: Window = window): boolean {
  if (isTopFrame(win)) return true;
  return win.innerWidth >= MIN_FRAME_WIDTH && win.innerHeight >= MIN_FRAME_HEIGHT;
}

/**
 * Run `boot` now if this frame is eligible, otherwise as soon as a resize
 * makes it eligible. Returns a disposer for the pending wait (no-op when
 * `boot` already ran).
 */
export function whenFrameEligible(boot: () => void, win: Window = window): () => void {
  if (isFrameEligible(win)) {
    boot();
    return () => undefined;
  }
  const onResize = (): void => {
    if (!isFrameEligible(win)) return;
    win.removeEventListener("resize", onResize);
    boot();
  };
  win.addEventListener("resize", onResize);
  return () => win.removeEventListener("resize", onResize);
}
