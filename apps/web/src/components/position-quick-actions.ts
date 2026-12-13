import { clamp } from "../canvas/actions";

const gap = 12;

// Use the rendered bounds so zoom, panning and automatic note height all
// affect the anchor, but never scale the toolbar itself.
function placement(
  target: DOMRect,
  title: DOMRect | undefined,
  contentBottom: number,
  bar: DOMRect,
  area: { left: number; top: number; right: number; bottom: number },
) {
  const { left, top, right, bottom } = area;
  const { width, height } = bar;
  const largeZone =
    title &&
    (target.height > (bottom - top) / 2 || target.width > right - left);
  const anchor =
    largeZone && title.right > left && title.left < right ? title : target;
  let x =
    (Math.max(left, anchor.left) + Math.min(right, anchor.right) - width) / 2;
  let y = target.top - gap - height;
  if (y < top) {
    if (!largeZone && contentBottom + gap + height <= bottom) {
      y = contentBottom + gap;
    } else if (title) {
      // A tall zone can fill the viewport. Leave its title and edge free.
      x = Math.max(target.left + gap, x);
      y = title.bottom + gap;
    } else {
      // For a tall note, prefer the open side before overlapping its text.
      if (target.right + gap + width <= right) x = target.right + gap;
      else if (target.left - gap - width >= left) x = target.left - gap - width;
      y = Math.max(top, target.top + gap);
    }
  }
  return {
    x: clamp(x, left, right - width),
    y: clamp(y, top, bottom - height),
  };
}

// React reattaches this ref on selection changes (the bar is keyed by id).
export function positionQuickActions(bar: HTMLDivElement | null) {
  const room = bar?.closest(".room-page");
  const stage = room?.querySelector(".canvas-viewport");
  const world = stage?.querySelector(".canvas-world");
  const target = world?.querySelector(".is-selected");
  if (!bar || !room || !stage || !world || !target) return;
  const title = target.querySelector(".zone-title");
  const header = room.querySelector(".room-chrome");
  const tools = room.querySelector(".bottom-toolbar");
  const zoom = room.querySelector(".zoom-controls");

  const update = () => {
    if (
      stage.hasAttribute("data-dragging") ||
      !stage.matches(".tool-select, .tool-hand")
    ) {
      bar.style.visibility = "hidden";
      return;
    }
    const rect = target.getBoundingClientRect();
    const viewport = stage.getBoundingClientRect();
    if (
      rect.right < viewport.left ||
      rect.left > viewport.right ||
      rect.bottom < viewport.top ||
      rect.top > viewport.bottom
    ) {
      bar.style.visibility = "hidden";
      return;
    }
    const banner = room.querySelector(".status-banner");
    const top =
      Math.max(
        viewport.top,
        header?.getBoundingClientRect().bottom ?? 0,
        tools?.getBoundingClientRect().bottom ?? 0,
        banner?.getBoundingClientRect().bottom ?? 0,
      ) + gap;
    const reactions = target.querySelector(".reaction-pills");
    const bottom =
      Math.min(viewport.bottom, zoom?.getBoundingClientRect().top ?? Infinity) -
      gap;
    const barRect = bar.getBoundingClientRect();
    let { x, y } = placement(
      rect,
      title?.getBoundingClientRect(),
      reactions?.getBoundingClientRect().bottom ?? rect.bottom,
      barRect,
      {
        left: viewport.left + gap,
        right: viewport.right - gap,
        top,
        bottom,
      },
    );
    // Dock on the left, moving down or up that edge for a nearby selection.
    // Fall back to the floating position only if the object fills the edge.
    if (
      bar.matches(".property-panel") &&
      viewport.width >= 760 &&
      window.innerHeight >= 530
    ) {
      const dockX = viewport.left + 16;
      const end = reactions?.getBoundingClientRect().bottom ?? rect.bottom;
      if (
        rect.left >= dockX + barRect.width + gap ||
        rect.top >= top + barRect.height + gap ||
        end <= top - gap
      ) {
        x = dockX;
        y = top;
      } else if (end + gap + barRect.height <= bottom) {
        x = dockX;
        y = end + gap;
      } else if (rect.right + gap + barRect.width < viewport.right - gap) {
        // Stay clear of neighbouring notes when the left dock is occupied.
        x = Math.max(rect.right + gap, viewport.right - barRect.width - 16);
        y = top;
      }
    }
    // A flipped toolbar opens away from the object if there's room below.
    const pickerHeight = 42;
    bar.toggleAttribute(
      "data-picker-below",
      (y >= rect.bottom || y < top + pickerHeight) &&
        y + barRect.height + pickerHeight <= bottom,
    );
    bar.style.transform = `translate(${x}px, ${y}px)`;
    bar.style.visibility = "visible";
  };

  // Geometry and viewport transforms are painted directly by the canvas.
  // Watch only this selection, never the full canvas or peer cursors.
  const changes = new MutationObserver(update);
  changes.observe(stage, { attributeFilter: ["class", "data-dragging"] });
  changes.observe(world, { attributeFilter: ["style"] });
  changes.observe(target, {
    attributeFilter: ["style", "d"],
    childList: true,
    subtree: true,
    characterData: true,
  });
  changes.observe(room, { childList: true });
  const sizes = new ResizeObserver(update);
  for (const node of [stage, header, target, title, bar, tools, zoom]) {
    if (node) sizes.observe(node);
  }
  update();
  return () => {
    changes.disconnect();
    sizes.disconnect();
  };
}
