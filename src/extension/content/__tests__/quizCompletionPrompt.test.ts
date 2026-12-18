/**
 * quizCompletionPrompt tests (FE-13) — bottom-of-article detection, the
 * ≥300-word eligibility gate, the one-prompt-per-article rule and SPA
 * navigation reset. Pure DOM (no React) inside a detached host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountQuizCompletionPrompt,
  type QuizCompletionPromptController,
} from "@/extension/content/quizCompletionPrompt";

const LONG_WORDS = 400;
const SHORT_WORDS = 40;

let host: HTMLElement;
let controller: QuizCompletionPromptController | null = null;
let wordCount = 0;
let url = "https://x.test/a";

function mountPrompt(): void {
  controller = mountQuizCompletionPrompt({
    host: host as unknown as ShadowRoot,
    getUrl: () => url,
    getWordCount: () => wordCount,
    onRequestQuiz: () => undefined,
  });
}

function chip(): HTMLElement {
  return host.querySelector("[data-rh-quiz-prompt]") as HTMLElement;
}

function setScroll(progress: number): void {
  // jsdom: scroll metrics are always 0 — pin them for the test (FE-08 note).
  const scrollable = 2000;
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: scrollable + 1000,
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
  Object.defineProperty(window, "scrollY", { configurable: true, value: scrollable * progress });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  wordCount = LONG_WORDS;
  url = "https://x.test/a";
  setScroll(0);
});
afterEach(() => {
  controller?.dispose();
  controller = null;
  host.remove();
  vi.restoreAllMocks();
});

describe("eligibility", () => {
  it("does not prompt for short articles even at the bottom", () => {
    wordCount = SHORT_WORDS;
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });

  it("does not prompt before the reader reaches the bottom", () => {
    mountPrompt();
    setScroll(0.5);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });

  it("prompts once ≥300 words AND ≥92% scroll progress", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("flex");
  });

  it("never prompts when nothing is scrollable (scrollHeight guard)", () => {
    mountPrompt();
    Object.defineProperty(document.documentElement, "scrollHeight", {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });
});

describe("one-shot per article", () => {
  it("keeps the chip visible while the reader scrolls away and back", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("flex");
    setScroll(0.2);
    controller!.evaluate();
    setScroll(0.95);
    controller!.evaluate();
    // One-shot bookkeeping: the same chip instance persists — no duplicate
    // triggers, and it stays actionable until clicked/dismissed.
    expect(chip().style.display).toBe("flex");
  });

  it("manual dismissal suppresses the prompt for the same article", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    const dismiss = host.querySelector("[data-rh-quiz-prompt-dismiss]") as HTMLButtonElement;
    dismiss.click();
    expect(chip().style.display).toBe("none");
    setScroll(0.2);
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });

  it("SPA navigation re-arms the prompt for the new article", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("flex");
    controller!.resetForNavigation("https://x.test/b");
    url = "https://x.test/b";
    setScroll(0.2);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("flex"); // fresh article → eligible again
  });

  it("hide() vanishes the chip WITHOUT consuming the one-shot (gate toggle)", () => {
    // "Trợ giúp chủ động" turned off mid-read → the chip must vanish at
    // once, but re-enabling the gate lets it come back for this article.
    let enabled = true;
    controller = mountQuizCompletionPrompt({
      host: host as unknown as ShadowRoot,
      getUrl: () => url,
      getWordCount: () => wordCount,
      isEnabled: () => enabled,
      onRequestQuiz: () => undefined,
    });
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("flex");

    enabled = false;
    controller!.hide();
    expect(chip().style.display).toBe("none");

    enabled = true;
    controller!.evaluate();
    expect(chip().style.display).toBe("flex"); // gate re-open → visible again
  });

  it("isEnabled gate blocks the prompt before it ever shows", () => {
    controller = mountQuizCompletionPrompt({
      host: host as unknown as ShadowRoot,
      getUrl: () => url,
      getWordCount: () => wordCount,
      isEnabled: () => false,
      onRequestQuiz: () => undefined,
    });
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });
});

describe("actions", () => {
  it("primary action consumes the chip and fires onRequestQuiz", () => {
    const onRequestQuiz = vi.fn();
    controller = mountQuizCompletionPrompt({
      host: host as unknown as ShadowRoot,
      getUrl: () => url,
      getWordCount: () => wordCount,
      onRequestQuiz,
    });
    setScroll(0.95);
    controller.evaluate();
    const action = host.querySelector("[data-rh-quiz-prompt-action]") as HTMLButtonElement;
    action.click();
    expect(onRequestQuiz).toHaveBeenCalledTimes(1);
    expect(chip().style.display).toBe("none");
    // Scrolling again does not re-prompt (consumed).
    setScroll(0.2);
    setScroll(0.95);
    controller.evaluate();
    expect(chip().style.display).toBe("none");
  });

  it("Escape dismisses and suppresses re-showing for the article", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(chip().style.display).toBe("none");
    setScroll(0.2);
    setScroll(0.95);
    controller!.evaluate();
    expect(chip().style.display).toBe("none");
  });

  it("never prompts when the isEnabled gate (FE-41 master switch) is off", () => {
    let enabled = false;
    controller = mountQuizCompletionPrompt({
      host: host as unknown as ShadowRoot,
      getUrl: () => url,
      getWordCount: () => wordCount,
      onRequestQuiz: () => undefined,
      isEnabled: () => enabled,
    });
    setScroll(0.95);
    controller.evaluate();
    expect(chip().style.display).toBe("none"); // gate off → suppressed

    // Turning the extension back ON re-arms evaluation — one shot applies.
    enabled = true;
    controller.evaluate();
    expect(chip().style.display).toBe("flex");
  });

  it("dispose removes the chip and the scroll listener stops evaluating", () => {
    mountPrompt();
    setScroll(0.95);
    controller!.evaluate();
    controller!.dispose();
    expect(host.querySelector("[data-rh-quiz-prompt]")).toBeNull();
    // No throw from listeners after dispose.
    window.dispatchEvent(new Event("scroll"));
  });
});
