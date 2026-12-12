import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type Ref,
} from "react";
import { arrowGeometry, type ArrowEndpoint } from "../arrow-geometry";
import { ArrowsBottomSvg } from "./ArrowsBottomSvg";
import { LabelsLayer, type LabelsLayerProps } from "./LabelsLayer";
import { TopSvg, type StrokeLayerProps } from "./TopSvg";

export type RedrawArrows = (affected?: string | ReadonlySet<string>) => void;

interface ArrowLayerProps extends Omit<LabelsLayerProps, "registerLabel"> {
  boxFor(id: string): ArrowEndpoint | undefined;
  redrawRef: Ref<RedrawArrows>;
  selectedId: string | undefined;
  strokeLayer: StrokeLayerProps;
}

function register<T>(nodes: Map<string, T>, id: string, node: T | null): void {
  if (node) nodes.set(id, node);
  else nodes.delete(id);
}

export function ArrowsLayer({
  arrows,
  boxFor,
  redrawRef,
  selectedId,
  onSelect,
  editingArrow,
  strokeLayer,
  ...labelEvents
}: ArrowLayerProps) {
  const paths = useRef(new Map<string, SVGPathElement>());
  const hits = useRef(new Map<string, SVGPathElement>());
  const heads = useRef(new Map<string, SVGPathElement>());
  const labels = useRef(new Map<string, HTMLDivElement>());
  const directions = useMemo(
    () => new Set(arrows.map((arrow) => `${arrow.fromId}:${arrow.toId}`)),
    [arrows],
  );
  const redraw = useCallback(
    (affected?: string | ReadonlySet<string>) => {
      // boxFor reads the rendered note height. Finish those reads before
      // changing any SVG path, which invalidates layout for the next read.
      const updates = [];
      for (const arrow of arrows) {
        if (
          typeof affected === "string" &&
          arrow.fromId !== affected &&
          arrow.toId !== affected
        )
          continue;
        if (
          affected &&
          typeof affected !== "string" &&
          !affected.has(arrow.fromId) &&
          !affected.has(arrow.toId)
        )
          continue;
        const from = boxFor(arrow.fromId);
        const to = boxFor(arrow.toId);
        const opposite = directions.has(`${arrow.toId}:${arrow.fromId}`);
        const geometry =
          from && to ? arrowGeometry(from, to, opposite) : undefined;
        updates.push({ id: arrow.id, geometry });
      }
      for (const { id, geometry } of updates) {
        const path = geometry?.path ?? "";
        const visible = paths.current.get(id);
        if (visible?.getAttribute("d") !== path) {
          visible?.setAttribute("d", path);
          hits.current.get(id)?.setAttribute("d", path);
          heads.current.get(id)?.setAttribute("d", path);
        }
        const label = labels.current.get(id);
        if (label) {
          label.hidden = !geometry;
          if (geometry) {
            const { x, y } = geometry.midpoint;
            label.style.transform = `translate(${x}px, ${y}px)`;
          }
        }
      }
    },
    [arrows, boxFor, directions],
  );
  useImperativeHandle(redrawRef, () => redraw, [redraw]);
  useLayoutEffect(() => {
    redraw();
  }, [redraw, editingArrow]);

  return (
    <>
      <ArrowsBottomSvg
        arrows={arrows}
        selectedId={selectedId}
        onSelect={onSelect}
        registerPath={(id, node) => register(paths.current, id, node)}
        registerHit={(id, node) => register(hits.current, id, node)}
      />
      <TopSvg
        {...strokeLayer}
        arrows={arrows}
        registerHead={(id, node) => register(heads.current, id, node)}
      />
      <LabelsLayer
        arrows={arrows}
        editingArrow={editingArrow}
        onSelect={onSelect}
        registerLabel={(id, node) => register(labels.current, id, node)}
        {...labelEvents}
      />
    </>
  );
}
