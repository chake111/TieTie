import { createRef } from "react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { initRoomDoc, type NormalizedArrow } from "@tietie/shared";
import { UndoController } from "../../sync/undo-controller";
import { ArrowsLayer, type RedrawArrows } from "./ArrowsLayer";

it("measures all endpoints before writing and skips unchanged SVG paths", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  const redraw = createRef<RedrawArrows>();
  const arrow = (fromId: string, toId: string): NormalizedArrow => ({
    id: fromId,
    fromId,
    toId,
    style: "solid",
    color: "ink",
    label: "",
    dangling: false,
  });
  const positions = new Map([
    ["a", 0],
    ["b", 200],
    ["c", 400],
    ["d", 600],
  ]);
  const writes = new MutationObserver(vi.fn());
  const { container, unmount } = render(
    <ArrowsLayer
      arrows={[arrow("a", "b"), arrow("c", "d")]}
      boxFor={(id) => {
        expect(writes.takeRecords()).toHaveLength(0);
        return { x: positions.get(id)!, y: 0, w: 100, h: 100, type: "rect" };
      }}
      redrawRef={redraw}
      selectedId={undefined}
      editingArrow={undefined}
      canEdit
      undo={undo}
      onSelect={() => true}
      onEdit={vi.fn()}
      onExit={vi.fn()}
      onLimit={vi.fn()}
      strokeLayer={{
        strokes: [],
        selectedIds: undefined,
        remoteSelections: new Map(),
        penColor: "ink",
        previewRef: null,
        registerStroke: vi.fn(),
        onStrokePress: vi.fn(),
        onStrokeSelect: vi.fn(),
      }}
    />,
  );
  try {
    writes.observe(container, { subtree: true, attributeFilter: ["d"] });
    positions.set("a", 50);
    redraw.current!();
    const changed = writes.takeRecords();
    // Visible stroke, hit target and arrowhead must move together.
    expect(changed).toHaveLength(3);
    const paths = changed.map(({ target }) =>
      (target as SVGPathElement).getAttribute("d"),
    );
    expect(paths[0]).toMatch(/^M 150 50 /);
    expect(new Set(paths).size).toBe(1);
    redraw.current!();
    expect(writes.takeRecords()).toHaveLength(0);
  } finally {
    writes.disconnect();
    unmount();
    undo.destroy();
    doc.destroy();
  }
});
