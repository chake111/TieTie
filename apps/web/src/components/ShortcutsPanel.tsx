import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Tool } from "../store/ui-store";
import { BoardIcon } from "./BoardIcon";
import { modifierKey as mod, toolShortcuts } from "./shortcut-keys";

const edit = [
  ["全选", mod, "A"],
  ["创建副本", mod, "D"],
  ["删除选中对象", "Delete", "或", "Backspace"],
  ["撤销", mod, "Z"],
  ["重做", mod, "Y", "或", mod, "Shift", "Z"],
  ["结束文字编辑", "Esc"],
  ["取消放置或新建的空便签", "Esc"],
] as const;

const comments = [
  ["发布批注", mod, "Enter"],
  ["丢弃草稿", "Esc"],
] as const;

const selection = [
  ["选中对象", "单击对象"],
  ["添加或移出选区", "Shift", "单击"],
  ["框选多个对象", "在空白处拖动"],
  ["编辑文字", "双击正文"],
] as const;

const viewport = [
  ["临时平移", "按住空格拖动"],
  ["中键平移", "按住鼠标中键拖动"],
  ["缩放画布", "鼠标滚轮"],
  ["显示全部内容", "点击缩放百分比"],
] as const;

const zones = [
  ["新建分区", "选分区工具后拖动"],
  ["编辑分区标题", "双击标题"],
  ["移动分区背景", "拖动标题或边框"],
  ["调整分区大小", "拖动选框四角"],
] as const;

function Commands({
  items,
}: {
  items: readonly (readonly [string, ...string[]])[];
}) {
  return (
    <dl>
      {items.map(([title, ...keys]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>
            {keys.map((key, index) =>
              /\p{Script=Han}/u.test(key) ? (
                <span key={key}>{key}</span>
              ) : (
                <kbd key={key + index}>{key}</kbd>
              ),
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ShortcutsPanel({
  tool,
  selectionCount,
  trigger,
  onClose,
}: {
  tool: Tool;
  selectionCount: number;
  trigger: RefObject<HTMLButtonElement | null>;
  onClose(): void;
}) {
  const selectionHeading =
    selectionCount > 1
      ? "选择与编辑 · 已选 " + selectionCount + " 项"
      : "选择与编辑";
  const [mouse, setMouse] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const returnToButton = useRef<HTMLButtonElement>(null);
  const groups = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (groups.current) groups.current.scrollTop = 0;
  }, [mouse]);

  const dismiss = useCallback(() => {
    onClose();
    returnToButton.current?.focus({ preventScroll: true });
  }, [onClose]);

  useLayoutEffect(() => {
    const popup = panel.current;
    const button = trigger.current;
    if (!popup || !button) return;
    const focused = document.activeElement;
    const editor = focused?.closest(
      "[contenteditable=true], [contenteditable=plaintext-only], textarea",
    );
    if (focused === button) returnToButton.current = button;
    if (!editor) popup.focus({ preventScroll: true });

    // Use a free gap next to the editor or selection. Keep the viewport fixed.
    function position() {
      if (!popup || !button) return;
      const anchor = button.getBoundingClientRect().right;
      const box = popup.getBoundingClientRect();
      const targets = editor
        ? [
            editor.closest(".canvas-comment, .sticky-note, .canvas-shape") ??
              editor,
          ]
        : document.querySelectorAll(".canvas-world .is-selected");
      const blocks = Array.from(targets, (el) => el.getBoundingClientRect())
        .filter(
          (rect) =>
            rect.bottom > box.top &&
            rect.top < box.bottom &&
            rect.left < anchor,
        )
        .sort((a, b) => b.left - a.left);
      let right = anchor;
      for (const rect of blocks) {
        if (rect.right > right - box.width && rect.left < right)
          right = rect.left - 12;
      }
      popup.style.right = right >= box.width + 16 ? anchor - right + "px" : "";
    }
    position();

    function outside(event: Event) {
      const node = event.target;
      if (
        node instanceof Node &&
        !popup?.contains(node) &&
        !button?.contains(node)
      )
        onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      } else if (
        editor &&
        event.target === editor &&
        !["Control", "Meta", "Alt", "Shift"].includes(event.key)
      ) {
        // The editor retains its caret. Let the original keystroke reach it.
        onClose();
      }
    }

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    document.addEventListener("pointerdown", outside, options);
    document.addEventListener("focusin", outside, options);
    document.addEventListener("keydown", onKey, options);
    editor?.addEventListener("input", onClose, { signal: listeners.signal });
    editor?.addEventListener("blur", onClose, { signal: listeners.signal });
    window.addEventListener("blur", onClose, { signal: listeners.signal });
    window.addEventListener("resize", position, { signal: listeners.signal });
    return () => listeners.abort();
  }, [trigger, onClose, dismiss]);

  return (
    <aside
      ref={panel}
      className="shortcuts-panel"
      role="dialog"
      tabIndex={-1}
      aria-modal="false"
      id="board-keys"
      aria-label="快捷键说明"
      onMouseDown={(event) => event.preventDefault()}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onClose();
      }}
    >
      <header>
        <div className="shortcut-views" role="group" aria-label="查看操作说明">
          <button
            type="button"
            aria-label="键盘快捷键"
            aria-pressed={!mouse}
            onClick={() => setMouse(false)}
          >
            <BoardIcon name="keyboard" size={18} />
            快捷键
          </button>
          <button
            type="button"
            aria-pressed={mouse}
            onClick={() => setMouse(true)}
          >
            <BoardIcon name="select" size={16} />
            鼠标操作
          </button>
        </div>
        <button
          className="action-icon"
          type="button"
          onClick={dismiss}
          aria-label="关闭快捷键说明"
          data-tip="收起说明 (Esc)"
        >
          <kbd>Esc</kbd>
          <BoardIcon name="close" size={17} />
        </button>
      </header>
      <div
        ref={groups}
        className="shortcut-groups"
        tabIndex={0}
        role="region"
        aria-label="工具与操作"
      >
        {mouse ? (
          <>
            <h3>{selectionHeading}</h3>
            <Commands items={selection} />
            <h3>画布视野</h3>
            <Commands items={viewport} />
            <h3>分区</h3>
            <Commands items={zones} />
          </>
        ) : (
          <>
            <h3>切换工具</h3>
            <ul>
              {toolShortcuts.map(([id, name, key]) => (
                <li key={id} aria-current={tool === id ? "true" : undefined}>
                  <BoardIcon name={id} size={16} />
                  {name}
                  <kbd>{key}</kbd>
                </li>
              ))}
            </ul>
            <h3>{selectionHeading}</h3>
            <p>全选与创建副本适用于便签、图形、笔迹和批注</p>
            <Commands items={edit} />
            <h3>批注草稿</h3>
            <Commands items={comments} />
          </>
        )}
      </div>
    </aside>
  );
}
