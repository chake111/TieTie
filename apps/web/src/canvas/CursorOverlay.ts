import { AVATAR_TONES } from "@tietie/shared";
import type { OnlineMember, RoomAwareness } from "../sync/awareness";
import type { Point } from "./actions";

const INTERPOLATION_MS = 83;

interface Cursor {
  node: HTMLDivElement;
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
  #frame: number | undefined;

  constructor(
    private readonly layer: HTMLElement,
    presence: RoomAwareness,
  ) {
    this.#unobserve = presence.observeCursors(this.#update);
  }

  destroy(): void {
    this.#unobserve();
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#cursors.clear();
    this.layer.replaceChildren();
  }

  #update = (peer: OnlineMember, point: Point | undefined): void => {
    const cursor = this.#cursors.get(peer.sessionId);
    if (!point) {
      cursor?.node.remove();
      this.#cursors.delete(peer.sessionId);
      return;
    }

    const now = performance.now();
    const node = cursor?.node ?? document.createElement("div");
    const className = `remote-cursor ${AVATAR_TONES[peer.color].className}`;
    if (node.className !== className) node.className = className;
    if (node.textContent !== peer.nickname) node.textContent = peer.nickname;
    if (!cursor) this.layer.append(node);
    this.#cursors.set(peer.sessionId, {
      node,
      from: cursor ? pointAt(cursor, now) : point,
      target: point,
      began: now,
    });
    if (this.#frame === undefined)
      this.#frame = requestAnimationFrame(this.#paint);
  };

  #paint = (now: number): void => {
    this.#frame = undefined;
    let active = false;
    for (const cursor of this.#cursors.values()) {
      const { x, y } = pointAt(cursor, now);
      cursor.node.style.transform = `translate(${x}px, ${y}px)`;
      if (now - cursor.began < INTERPOLATION_MS) active = true;
    }
    if (active) this.#frame = requestAnimationFrame(this.#paint);
  };
}
