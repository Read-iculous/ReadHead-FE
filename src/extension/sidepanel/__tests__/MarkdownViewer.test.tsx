/**
 * MarkdownViewer — inline-code highlighting must never turn AI text into
 * live markup (B1: an unknown `language-xxx` prefix used to skip escaping).
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownViewer } from "@/extension/sidepanel/components/MarkdownViewer";

describe("MarkdownViewer inline code", () => {
  it("escapes HTML when the language prefix is unknown", () => {
    const { container } = render(
      <MarkdownViewer text={"see `language-zz <img src=x data-probe=1>` here"} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-probe]")).toBeNull();
    expect(container.textContent).toContain("<img src=x data-probe=1>");
  });

  it("escapes HTML for a known language too (Prism tokenizes as text)", () => {
    const { container } = render(
      <MarkdownViewer text={"`language-js const a = '<b onclick=x>hi</b>'`"} />,
    );
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("code span.token")).not.toBeNull();
    expect(container.textContent).toContain("<b onclick=x>hi</b>");
  });

  it("renders plain inline code as text", () => {
    const { container } = render(<MarkdownViewer text={"use `<div>` tags"} />);
    expect(container.querySelector("code div")).toBeNull();
    expect(container.querySelector("code")?.textContent).toBe("<div>");
  });
});
