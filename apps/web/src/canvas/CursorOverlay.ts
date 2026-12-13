import { AVATAR_TONES } from "@tietie/shared";
import type { RoomUiStore } from "../store/ui-store";
import type { OnlineMember, RoomAwareness } from "../sync/awareness";
import type { Point } from "./actions";

const INTERPOLATION_MS = 83;

interface Cursor {
  node: HTMLDivElement;
  label: HTMLSpanElement;
  from: Point;
  target: Point;
  began: number;
}

function pointAt({ from, target, began }: Cursor, now: number): Point {
  const fraction = Math.min(1, Math.max(0, (now - began) / INTERPOLATION_MS));
  return {
    x: from.x + (target.x - from.x) * fraction,
    y: from.y + (target.y - from.y) * fraction,
  };
}

export class CursorOverlay {
  readonly #cursors = new Map<number, Cursor>();
  readonly #unobserve: () => void;
  readonly #unsubscribe: () => void;
  readonly #sizes = new WeakMap<Element, ResizeObserverSize>();
  readonly #resize = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      if (borderBoxSize[0]) this.#sizes.set(target, borderBoxSize[0]);
    }
    this.#schedule();
  });
  #frame: number | undefined;
  #editor?: Element;

  constructor(
    private readonly layer: HTMLElement,
    presence: RoomAwareness,
    private readonly ui: RoomUiStore,
  ) {
    this.#resize.observe(layer);
    this.#unsubscribe = ui.subscribe((next, previous) => {
      if (
        next.viewport !== previous.viewport ||
        next.editing !== previous.editing ||
        next.commentDraft !== previous.commentDraft
      )
        this.#schedule();
    });
    this.#unobserve = presence.observeCursors(this.#update);
  }

  destroy(): void {
    this.#unobserve();
    this.#unsubscribe();
    this.#resize.disconnect();
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#cursors.clear();
    this.layer.replaceChildren();
  }

  #update = (peer: OnlineMember, point: Point | undefined): void => {
    const cursor = this.#cursors.get(peer.sessionId);
    if (!point) {
      if (cursor) this.#resize.unobserve(cursor.label);
      cursor?.node.remove();
      this.#cursors.delete(peer.sessionId);
      return;
    }

    const now = performance.now();
    const node = cursor?.node ?? document.createElement("div");
    const label = cursor?.label ?? document.createElement("span");
    const className = `remote-cursor ${AVATAR_TONES[peer.color].className}`;
    if (node.className !== className) node.className = className;
    if (label.textContent !== peer.nickname) label.textContent = peer.nickname;
    if (!cursor) {
      node.append(label);
      this.layer.append(node);
      this.#resize.observe(label);
    }
    this.#cursors.set(peer.sessionId, {
      node,
      label,
      from: cursor ? pointAt(cursor, now) : point,
      target: point,
      began: now,
    });
    this.#schedule();
  };

  #schedule() {
    if (this.#cursors.size && this.#frame === undefined)
      this.#frame = requestAnimationFrame(this.#paint);
  }

  #paint = (now: number): void => {
    this.#frame = undefined;
    let active = false;
    const { viewport, editing, commentDraft } = this.ui.getState();
    const editor =
      (editing || commentDraft) &&
      document.activeElement?.matches(
        "[contenteditable], .comment-draft textarea",
      )
        ? document.activeElement
        : undefined;
    if (this.#editor !== editor) {
      if (this.#editor) this.#resize.unobserve(this.#editor);
      if (editor) this.#resize.observe(editor);
      this.#editor = editor;
    }
    const area = editor?.getBoundingClientRect();
    const stage = area
      ? this.layer.closest(".canvas-viewport")?.getBoundingClientRect()
      : undefined;
    const bounds = this.#sizes.get(this.layer);
    for (const cursor of this.#cursors.values()) {
      const { x, y } = pointAt(cursor, now);
      cursor.node.style.transform = `translate(${x}px, ${y}px) scale(${1 / viewport.zoom})`;
      // Keep the pointer on its world coordinate. Only move its name tag.
      const size = this.#sizes.get(cursor.label);
      if (bounds && size) {
        const px = x * viewport.zoom + viewport.x;
        const py = y * viewport.zoom + viewport.y;
        const right = bounds.inlineSize - px;
        const bottom = bounds.blockSize - py;
        cursor.node.toggleAttribute(
          "data-outside",
          Math.min(px, py, right, bottom) < 0,
        );
        cursor.label.toggleAttribute("data-left", right < size.inlineSize + 14);
        cursor.label.toggleAttribute(
          "data-above",
          bottom < size.blockSize + 16,
        );
      }
      const dx = x * viewport.zoom + viewport.x + (stage?.left ?? 0);
      const dy = y * viewport.zoom + viewport.y + (stage?.top ?? 0);
      const width = (size?.inlineSize ?? 0) + 14;
      const height = (size?.blockSize ?? 0) + 16;
      cursor.node.toggleAttribute(
        "data-obscures-editor",
        Boolean(
          area &&
          dx + width > area.left &&
          dx - width < area.right &&
          dy + height > area.top &&
          dy - height < area.bottom,
        ),
      );
      if (now - cursor.began < INTERPOLATION_MS) active = true;
    }
    if (active) this.#frame = requestAnimationFrame(this.#paint);
  };
}
