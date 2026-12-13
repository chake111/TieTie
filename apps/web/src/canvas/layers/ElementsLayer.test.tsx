import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  getRoomRoots,
  initRoomDoc,
  type NormalizedElement,
} from "@tietie/shared";
import { UndoController } from "../../sync/undo-controller";
import { ElementsLayer } from "./ElementsLayer";

const shape: NormalizedElement = {
  id: "a",
  type: "rect",
  color: "white",
  fontSize: "md",
  text: "A",
  x: 0,
  y: 0,
  w: 180,
  h: 120,
  zIndex: 0,
  authorId: "",
  authorName: "",
};

const disposables: (() => void)[] = [];
function layer() {
  const doc = initRoomDoc();
  getRoomRoots(doc).elements.set(
    shape.id,
    new Y.Map<unknown>([
      ["type", shape.type],
      ["text", new Y.Text(shape.text)],
    ]),
  );
  const undo = new UndoController(doc);
  disposables.push(() => {
    undo.destroy();
    doc.destroy();
  });
  return (elements: NormalizedElement[], editingId?: string) => (
    <ElementsLayer
      elements={elements}
      selectedIds={undefined}
      arrowStart={undefined}
      editingId={editingId}
      canEdit
      undo={undo}
      remoteSelections={new Map()}
      reactions={new Map()}
      clientId="guest"
      onRegister={vi.fn()}
      onPress={vi.fn()}
      onEdit={vi.fn()}
      onExit={vi.fn()}
      onLimit={vi.fn()}
      onReact={vi.fn()}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const dispose of disposables.splice(0)) dispose();
});

it("positions every shape before measuring and defers indicator writes until all reads finish", () => {
  const reads: string[][] = [];
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => {
    reads.push(
      Array.from(
        document.querySelectorAll<HTMLElement>(".canvas-shape"),
        (node) => node.style.width,
      ),
    );
    expect(document.querySelector(".shape-overflow:not([hidden])")).toBeNull();
    return 40;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(20);
  const draw = layer();
  const { container } = render(draw([shape, { ...shape, id: "b", w: 240 }]));
  expect(reads).toEqual([
    ["180px", "240px"],
    ["180px", "240px"],
  ]);
  expect(
    container.querySelectorAll(".shape-overflow:not([hidden])"),
  ).toHaveLength(2);
});

it("only remeasures changed shape text, dimensions, font or type and resumes on editor exit", () => {
  const reads = vi
    .spyOn(Element.prototype, "scrollHeight", "get")
    .mockReturnValue(40);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(20);
  const draw = layer();
  const { container, rerender } = render(draw([shape]));
  expect(reads).toHaveBeenCalledTimes(1);
  rerender(draw([{ ...shape, x: 30 }]));
  expect(reads).toHaveBeenCalledTimes(1);
  reads.mockReturnValue(20);
  let current = shape;
  for (const change of [
    { w: 200 },
    { h: 160 },
    { fontSize: "lg" },
    { text: "AA" },
    { type: "circle" },
  ] as const) {
    current = { ...current, ...change };
    reads.mockClear();
    rerender(draw([current]));
    expect(reads).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector<HTMLElement>(".shape-overflow")?.hidden,
    ).toBe(true);
  }
  reads.mockClear();
  rerender(draw([current], shape.id));
  expect(container.querySelector(".shape-overflow")).toBeNull();
  expect(reads).not.toHaveBeenCalled();
  reads.mockReturnValue(40);
  rerender(draw([current]));
  expect(reads).toHaveBeenCalledTimes(1);
  expect(container.querySelector<HTMLElement>(".shape-overflow")?.hidden).toBe(
    false,
  );
  rerender(draw([]));
  expect(reads).toHaveBeenCalledTimes(1);
});
