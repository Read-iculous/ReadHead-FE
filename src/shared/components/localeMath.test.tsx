import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import Markdown from "./Markdown";
import {
  translate as t,
  setInterfaceLanguage,
  useInterfaceLanguage,
} from "@/shared/i18n";
import vi from "@/shared/i18n/locales/vi.json";
import en from "@/shared/i18n/locales/en.json";
afterEach(() => {
  cleanup();
  setInterfaceLanguage("vi");
});
it("keeps translation keys in parity and renders both interface languages", () => {
  expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  function Label() {
    useInterfaceLanguage();
    return <button>{t("Lưu ghi chú")}</button>;
  }
  setInterfaceLanguage("en");
  render(<Label />);
  expect(screen.getByRole("button").textContent).toBe("Save note");
});
it("renders local math while rejecting raw HTML and untrusted math links", () => {
  const { container } = render(
    <Markdown
      text={
        "Energy $E=mc^2$.\n\n$$\\frac{1}{2}$$\n\n<script>alert(1)</script>\n\n$\\href{javascript:alert(1)}{bad}$"
      }
    />,
  );
  expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
});
