import { expect, it } from "vitest";
import { locateText } from "./textAnchor";
it("anchors whitespace-normalized text across nodes and refuses ambiguous snippets", () => {
  document.body.innerHTML =
    "<article><p>One <b>precise</b>\n  source passage.</p></article>";
  expect(
    locateText("One precise source passage.")?.toString().replace(/\s+/g, " "),
  ).toBe("One precise source passage.");
  document
    .querySelector("article")!
    .insertAdjacentHTML("beforeend", "<p>One precise source passage.</p>");
  expect(locateText("One precise source passage.")).toBeNull();
  expect(locateText("p-1")).toBeNull();
});
