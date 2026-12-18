import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { MarkdownLite } from "../MarkdownLite";

describe("MarkdownLite (in-page toast renderer)", () => {
  it("renders bold, italic and inline code without literal asterisks", () => {
    const { container } = render(
      <MarkdownLite text={"**Định nghĩa** của *thú cưng* và `pet`"} />,
    );
    expect(container.querySelectorAll("strong")).toHaveLength(1);
    expect(container.querySelector("strong")!.textContent).toBe("Định nghĩa");
    expect(container.querySelectorAll("em")).toHaveLength(1);
    expect(container.querySelectorAll("code")).toHaveLength(1);
    expect(container.textContent).not.toContain("**");
  });

  it("groups bullet lines into a single list", () => {
    const { container } = render(
      <MarkdownLite text={"Đầu bài:\n- Làm việc\n- Lấy sản phẩm\n- Bạn đồng hành"} />,
    );
    const list = container.querySelector("ul");
    expect(list).not.toBeNull();
    expect(list!.querySelectorAll("li")).toHaveLength(3);
    expect(container.textContent).not.toContain("-");
  });

  it("groups ordered lines into an <ol>", () => {
    const { container } = render(<MarkdownLite text={"1. Một\n2. Hai\n3. Ba"} />);
    const list = container.querySelector("ol");
    expect(list).not.toBeNull();
    expect(list!.querySelectorAll("li")).toHaveLength(3);
  });

  it("strips [p-N] citation markers (no pills in the toast)", () => {
    const { container } = render(
      <MarkdownLite text={"Đoạn bạn chọn [p-1] là **định nghĩa** [p-2]."} />,
    );
    expect(container.textContent).not.toContain("[p-");
    expect(container.querySelector("strong")!.textContent).toBe("định nghĩa");
  });

  it("hides a trailing partial marker while streaming", () => {
    const { container } = render(<MarkdownLite text={"Đoạn [p-"} streaming />);
    expect(container.textContent).toBe("Đoạn");
  });

  it("keeps a lone [ pair in ordinary text", () => {
    const { container } = render(<MarkdownLite text={"mảng[0] và [ngoặc]"} />);
    expect(container.textContent).toContain("[ngoặc]");
  });
});
