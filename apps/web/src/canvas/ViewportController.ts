import { CANVAS_TOKENS, FIT_ZOOM, VIEWPORT_ZOOM } from "@tietie/shared";
import type { Viewport } from "../store/ui-store";
import { clamp, type Box, type Point } from "./actions";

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
    const { width, height } = this.stage.getBoundingClientRect();
    const {
      horizontal,
      top: topPadding,
      bottom: bottomPadding,
    } = FIT_ZOOM.padding;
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
    if (
      event.target instanceof Element &&
      event.target.closest(".shape-editor, .comment-editor")
    )
      return;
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
