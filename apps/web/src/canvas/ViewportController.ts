import { CANVAS_TOKENS, FIT_ZOOM, VIEWPORT_ZOOM } from "@tietie/shared";
import type { Viewport } from "../store/ui-store";
import { clamp, type Box, type Point } from "./actions";

const controlGap = 12;

export class ViewportController {
  #value: Viewport;
  #idleTimer: number | undefined;

  constructor(
    private readonly stage: HTMLElement,
    private readonly world: HTMLElement,
    private readonly initial: Viewport,
    private readonly onChange: (value: Viewport) => void,
  ) {
    this.#value = initial;
    this.#paint();
    this.stage.addEventListener("wheel", this.#wheel, { passive: false });
  }

  get value(): Viewport {
    return this.#value;
  }

  screenToWorld(client: Point): Point {
    const bounds = this.stage.getBoundingClientRect();
    const { x, y, zoom } = this.#value;
    return {
      x: (client.x - bounds.left - x) / zoom,
      y: (client.y - bounds.top - y) / zoom,
    };
  }

  pan(x: number, y: number): void {
    this.#change({ x, y, zoom: this.#value.zoom });
  }

  reveal(node: Element | Range): void {
    const stage = this.stage.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    if (!box.height) return;
    const gap = controlGap;
    // A note may be several screens tall. If it cannot fit, keep the
    // user's position on that axis instead of jumping to the first line.
    const left =
      box.width > stage.width - gap * 2
        ? box.left
        : clamp(box.left, stage.left + gap, stage.right - gap - box.width);
    const { top, bottom } = this.#visibleRows(stage, left, left + box.width);
    const y =
      box.height > bottom - top
        ? box.top
        : clamp(box.top, top, bottom - box.height);
    if (left !== box.left || y !== box.top)
      this.pan(this.#value.x + left - box.left, this.#value.y + y - box.top);
  }

  // Fit considers the entire viewport. A single editor only needs clearance
  // from controls that overlap its horizontal span.
  #visibleRows(stage: DOMRect, left = stage.left, right = stage.right) {
    const gap = controlGap;
    let top = stage.top + gap;
    let bottom = stage.bottom - gap;
    const controls = this.stage
      .closest(".room-page")
      ?.querySelectorAll(
        ".room-heading, .room-topbar-actions, .status-banner, .bottom-toolbar, .zoom-controls",
      );
    for (const control of controls ?? []) {
      const rect = control.getBoundingClientRect();
      if (rect.right < left - gap || rect.left > right + gap) continue;
      if (control.matches(".zoom-controls"))
        bottom = Math.min(bottom, rect.top - gap);
      else top = Math.max(top, rect.bottom + gap);
    }
    return { top, bottom };
  }

  zoomBy(delta: number): void {
    const { width, height } = this.stage.getBoundingClientRect();
    this.#zoomAt(this.#value.zoom + delta, width / 2, height / 2);
  }

  fit(boxes: readonly Box[]): void {
    if (boxes.length === 0) {
      this.#change(FIT_ZOOM.emptyViewport);
      return;
    }
    const left = Math.min(...boxes.map(({ x }) => x));
    const top = Math.min(...boxes.map(({ y }) => y));
    const right = Math.max(...boxes.map(({ x, w }) => x + w));
    const bottom = Math.max(...boxes.map(({ y, h }) => y + h));
    const stage = this.stage.getBoundingClientRect();
    const { width, height } = stage;
    const visible = this.#visibleRows(stage);
    const { horizontal } = FIT_ZOOM.padding;
    const topPadding = Math.max(FIT_ZOOM.padding.top, visible.top - stage.top);
    const bottomPadding = Math.max(
      FIT_ZOOM.padding.bottom,
      stage.bottom - visible.bottom,
    );
    const zoom = clamp(
      Math.min(
        (width - 2 * horizontal) / Math.max(1, right - left),
        (height - topPadding - bottomPadding) / Math.max(1, bottom - top),
      ),
      FIT_ZOOM.min,
      FIT_ZOOM.max,
    );
    this.#change({
      x: width / 2 - ((left + right) * zoom) / 2,
      y:
        (height + topPadding - bottomPadding) / 2 - ((top + bottom) * zoom) / 2,
      zoom,
    });
  }

  destroy(): void {
    this.stage.removeEventListener("wheel", this.#wheel);
    window.clearTimeout(this.#idleTimer);
    this.world.style.removeProperty("will-change");
  }

  #wheel = (event: WheelEvent): void => {
    if (event.target instanceof Element) {
      const body = event.target.closest(".comment-body");
      if (
        event.target.closest(".shape-editor, .comment-editor") ||
        (body && body.scrollHeight > body.clientHeight)
      )
        return;
    }
    event.preventDefault();
    const bounds = this.stage.getBoundingClientRect();
    const factor =
      event.deltaY < 0 ? VIEWPORT_ZOOM.wheelIn : VIEWPORT_ZOOM.wheelOut;
    this.#zoomAt(
      this.#value.zoom * factor,
      event.clientX - bounds.left,
      event.clientY - bounds.top,
    );
  };

  #zoomAt(value: number, pointerX: number, pointerY: number): void {
    const zoom = clamp(value, VIEWPORT_ZOOM.min, VIEWPORT_ZOOM.max);
    if (zoom === this.#value.zoom) return;
    const ratio = zoom / this.#value.zoom;
    this.#change({
      x: pointerX - (pointerX - this.#value.x) * ratio,
      y: pointerY - (pointerY - this.#value.y) * ratio,
      zoom,
    });
  }

  #change(value: Viewport): void {
    this.#value = value;
    this.world.style.willChange = "transform";
    this.#paint();
    this.onChange(value);
    window.clearTimeout(this.#idleTimer);
    this.#idleTimer = window.setTimeout(
      () => this.world.style.removeProperty("will-change"),
      150,
    );
  }

  #paint(): void {
    const { x, y, zoom } = this.#value;
    const spacing = CANVAS_TOKENS.dotSpacing * zoom;
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    this.stage.style.backgroundPosition = `${x}px ${y}px`;
    this.stage.style.backgroundSize = `${spacing}px ${spacing}px`;
    this.stage.style.setProperty(
      "--dot-radius",
      `${CANVAS_TOKENS.dotRadius * zoom}px`,
    );
  }
}
