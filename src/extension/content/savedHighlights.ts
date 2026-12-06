import { contentText } from "./labels";
import { locateText } from "./textAnchor";
import type { HighlightColor } from "@/shared/types/api/library";
import type { Result } from "@/shared/types/messages";
type SavedMark = {
  id: string;
  highlighted_text: string;
  color: HighlightColor;
  user_note: string | null;
  version: number;
};
const colors: Record<HighlightColor, string> = {
  yellow: "#f5df83",
  green: "#b6e8c7",
  blue: "#b7d5ff",
  pink: "#f7bdd5",
};
const registry = (
  CSS as typeof CSS & {
    highlights?: {
      set: (name: string, value: unknown) => void;
      delete: (name: string) => void;
    };
  }
).highlights;
const HighlightRange = (
  window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
).Highlight;
const style = document.createElement("style");
style.textContent = Object.entries(colors)
  .map(
    ([color, background]) =>
      `::highlight(readhead-saved-${color}){background:${background};color:#172338}`,
  )
  .join("\n");
document.documentElement.append(style);
let generation = 0;
let anchors: Array<{ item: SavedMark; range: Range }> = [];
export function clearSavedHighlights() {
  generation += 1;
  anchors = [];
  closeEditor();
  for (const color of Object.keys(colors))
    registry?.delete(`readhead-saved-${color}`);
}
export async function refreshSavedHighlights() {
  clearSavedHighlights();
  if (!registry || !HighlightRange) return;
  const request = generation;
  const url = location.href;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: "READ_PAGE_HIGHLIGHTS",
    })) as Result<SavedMark[]>;
    if (!response.ok || request !== generation || url !== location.href) return;
    const ranges: Record<HighlightColor, Range[]> = {
      yellow: [],
      green: [],
      blue: [],
      pink: [],
    };
    for (const item of response.value) {
      if (!(item.color in ranges) || !item.highlighted_text) continue;
      const range = locateText(item.highlighted_text);
      if (range) {
        ranges[item.color].push(range);
        anchors.push({ item, range });
      }
    }
    for (const color of Object.keys(colors) as HighlightColor[])
      registry.set(
        `readhead-saved-${color}`,
        new HighlightRange(...ranges[color]),
      );
  } catch {
    /* A missing anchor or offline response never changes the host DOM. */
  }
}

let editor: HTMLElement | undefined;
let previousFocus: HTMLElement | null = null;
function closeEditor() {
  editor?.remove();
  editor = undefined;
  previousFocus?.focus({ preventScroll: true });
  previousFocus = null;
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeEditor();
});
document.addEventListener("click", (event) => {
  if (event.composedPath().includes(editor!)) return;
  const match = anchors.find(({ range }) =>
    Array.from(range.getClientRects()).some(
      (rect) =>
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom,
    ),
  );
  if (!match || !window.getSelection()?.isCollapsed) return;
  closeEditor();
  previousFocus = document.activeElement as HTMLElement | null;
  const { item } = match;
  editor = document.createElement("readhead-highlight-editor");
  const shadow = editor.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent =
    ":host{all:initial;position:fixed;bottom:18px;right:18px;z-index:2147483647}section{font:14px/1.6 system-ui;background:#fff;color:#172338;border:1px solid #dae2ed;border-radius:16px;box-shadow:0 12px 45px #19314b33;padding:20px;width:min(320px,calc(100vw - 48px));box-sizing:border-box}h2{font-size:16px;margin:0 0 10px}label{display:block;font-size:12px;margin:10px 0 4px}textarea,select{font:inherit;width:100%;box-sizing:border-box;border:1px solid #dce5ef;border-radius:8px;padding:8px;background:#fff;color:inherit}button{font:600 12px system-ui;padding:9px 11px;border:1px solid #dce5ef;border-radius:8px;background:#f0f5ff;color:#2056aa;cursor:pointer;margin:12px 4px 0 0}button:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid #2563eb;outline-offset:2px}p{font-size:12px;margin:8px 0 0}";
  const panel = document.createElement("section");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", contentText("Chỉnh sửa ghi chú"));
  const title = document.createElement("h2");
  title.textContent = contentText("Ghi chú trên trang");
  const noteLabel = document.createElement("label");
  noteLabel.textContent = contentText("Ghi chú của bạn");
  const note = document.createElement("textarea");
  note.rows = 4;
  note.maxLength = 10000;
  note.value = item.user_note || "";
  noteLabel.append(note);
  const colorLabel = document.createElement("label");
  colorLabel.textContent = contentText("Màu đánh dấu");
  const color = document.createElement("select");
  for (const [value, label] of [
    ["yellow", "Vàng"],
    ["green", "Xanh lá"],
    ["blue", "Xanh dương"],
    ["pink", "Hồng"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = contentText(label);
    color.append(option);
  }
  color.value = item.color;
  colorLabel.append(color);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const save = document.createElement("button");
  save.textContent = contentText("Lưu ghi chú");
  const remove = document.createElement("button");
  remove.textContent = contentText("Xóa");
  const close = document.createElement("button");
  close.textContent = contentText("Đóng");
  close.onclick = closeEditor;
  let confirmDelete = false;
  const submit = async (deleting: boolean) => {
    save.disabled = true;
    remove.disabled = true;
    status.textContent = contentText("Đang lưu…");
    try {
      const response = (await chrome.runtime.sendMessage({
        type: "EDIT_PAGE_HIGHLIGHT",
        id: item.id,
        version: item.version,
        note: note.value,
        color: color.value,
        remove: deleting,
      })) as Result<null>;
      if (!response.ok) throw new Error(response.error);
      status.textContent = contentText(
        "Đã ghi nhận. Kiểm tra trạng thái đồng bộ trong ReadHead.",
      );
      setTimeout(() => void refreshSavedHighlights(), 800);
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Chưa lưu được. Nội dung vẫn được giữ.";
      save.disabled = false;
      remove.disabled = false;
    }
  };
  save.onclick = () => void submit(false);
  remove.onclick = () => {
    if (!confirmDelete) {
      confirmDelete = true;
      remove.textContent = contentText("Xác nhận xóa");
    } else void submit(true);
  };
  panel.append(title, noteLabel, colorLabel, save, remove, close, status);
  shadow.append(style, panel);
  document.documentElement.append(editor);
  note.focus();
});
