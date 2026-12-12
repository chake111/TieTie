import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PointerEvent,
} from "react";
import { useStore } from "zustand";
import * as Y from "yjs";
import {
  selectVisibleArrows,
  VIEWPORT_ZOOM,
  WORLD_MAX,
  WORLD_MIN,
  type ElementType,
  type NormalizedRoom,
  type ReactionEmoji,
  type StrokeColor,
} from "@tietie/shared";
import type { Identity } from "../store/identity-store";
import { ShortcutsModal } from "../components/ShortcutsModal";
import {
  selectObjects,
  type RoomUiStore,
  type Tool,
  type Viewport,
} from "../store/ui-store";
import type { OnlineMember, RoomAwareness } from "../sync/awareness";
import type { UndoController } from "../sync/undo-controller";
import type { ReactionBurst, ReactionDirectory } from "../sync/reactions-index";
import {
  addArrow,
  addComment,
  addElement,
  addStroke,
  addZone,
  clamp,
  compareZOrder,
  deleteSelection,
  moveObjects,
  resizeObject,
  roomHasSpace,
  updateObjectGeometry,
  type Box,
  type Corner,
  type ObjectRoot,
  type ObjectShape,
  type Point,
} from "./actions";
import { ArrowsLayer, type RedrawArrows } from "./layers/ArrowsLayer";
import type { ArrowEndpoint } from "./arrow-geometry";
import { ElementsLayer, paintElement } from "./layers/ElementsLayer";
import { CommentsLayer } from "./layers/CommentsLayer";
import { paintZone, ZonesLayer } from "./layers/ZonesLayer";
import { ViewportController } from "./ViewportController";
import { CursorOverlay } from "./CursorOverlay";
import { intersects, marqueeBounds, paintMarquee } from "./MarqueeController";
import { PenController, strokeBounds, strokePath } from "./PenController";

type PanGesture = {
  kind: "pan";
  pointerId: number;
  origin: Point;
  viewport: Viewport;
};
type ObjectGesture = {
  kind: "move" | "resize";
  root: ObjectRoot;
  shape: ObjectShape;
  pointerId: number;
  id: string;
  origin: Point;
  original: Box;
  current: Box;
  zoom: number;
  corner: Corner | undefined;
  moved: boolean;
};
type GroupGesture = {
  kind: "group";
  pointerId: number;
  origin: Point;
  zoom: number;
  moved: boolean;
  ids: ReadonlySet<string>;
  original: ReadonlyMap<string, Point>;
  current: Map<string, Point>;
};
type MarqueeGesture = {
  kind: "marquee";
  pointerId: number;
  origin: Point;
  worldOrigin: Point;
  selection: Box | undefined;
};
type PenGesture = {
  kind: "pen";
  pointerId: number;
  pen: PenController;
  color: StrokeColor;
};
type Gesture =
  PanGesture | ObjectGesture | GroupGesture | MarqueeGesture | PenGesture;

interface CanvasStageProps {
  doc: Y.Doc;
  view: NormalizedRoom;
  undo: UndoController;
  ui: RoomUiStore;
  identity: Identity;
  presence: RoomAwareness | undefined;
  members: readonly OnlineMember[];
  objectLimit: number;
  canEdit: boolean;
  canDelete: boolean;
  canSelectText: boolean;
  selectedArrowId: string | undefined;
  onDuplicate(ids: ReadonlySet<string>): void;
  reactions: ReactionDirectory;
  bursts: readonly ReactionBurst[];
  onReact(id: string, emoji: ReactionEmoji): void;
  onBurstEnd(id: number): void;
}

const keys = new Map<string, Tool>([
  ["v", "select"],
  ["h", "hand"],
  ["n", "note"],
  ["r", "rect"],
  ["o", "circle"],
  ["f", "zone"],
  ["l", "arrow"],
  ["p", "pen"],
  ["c", "comment"],
]);

function pointAt(event: Pick<PointerEvent, "clientX" | "clientY">): Point {
  return { x: event.clientX, y: event.clientY };
}

function toggleObjectSelection(ui: RoomUiStore, id: string): void {
  const current = ui.getState().selected;
  const next = new Set(current?.kind === "objects" ? current.ids : undefined);
  if (!next.delete(id)) next.add(id);
  ui.setState({ selected: selectObjects(next) });
}

export function CanvasStage({
  doc,
  view,
  undo,
  ui,
  identity,
  presence,
  members,
  objectLimit,
  canEdit,
  canDelete,
  canSelectText,
  selectedArrowId,
  onDuplicate,
  reactions,
  bursts,
  onReact,
  onBurstEnd,
}: CanvasStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const cursorsRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);
  const penPreview = useRef<SVGPathElement>(null);
  const viewportRef = useRef<ViewportController | null>(null);
  const redrawArrows = useRef<RedrawArrows | null>(null);
  const gestureRef = useRef<Gesture | undefined>(undefined);
  // Pointer handlers read the last committed view so a peer's text edit
  // doesn't replace the onPress prop on every card.
  const gestureView = useRef(view);
  useLayoutEffect(() => {
    gestureView.current = view;
  }, [view]);
  const spacePressed = useRef(false);
  const nodes = useRef(new Map<string, HTMLElement>());
  const zoneNodes = useRef(new Map<string, HTMLElement>());
  const strokeNodes = useRef(new Map<string, SVGGElement>());
  const commentNodes = useRef(new Map<string, HTMLElement>());
  const ids = useRef(new WeakMap<Element, string>());
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const tool = useStore(ui, (state) => state.tool);
  const penColor = useStore(ui, (state) => state.penColor);
  const commentDraft = useStore(ui, (state) => state.commentDraft);
  const collapsedIds = useStore(ui, (state) => state.collapsedCommentIds);
  const selected = useStore(ui, (state) => state.selected);
  const arrowStart = useStore(ui, (state) => state.arrowStart);
  const editing = useStore(ui, (state) => state.editing);
  const zoom = useStore(ui, (state) => state.viewport.zoom);
  const remoteSelections = useMemo(() => {
    const owners = new Map<string, OnlineMember[]>();
    for (const member of members) {
      for (const id of member.selectedIds) {
        const previous = owners.get(id);
        if (previous) previous.push(member);
        else owners.set(id, [member]);
      }
    }
    return owners;
  }, [members]);

  const elements = useMemo(
    () => [...view.elements.values()].sort(compareZOrder),
    [view.elements],
  );
  const strokes = useMemo(
    () =>
      [...view.strokes.values()].sort((left, right) =>
        left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
      ),
    [view.strokes],
  );
  const selectableIds = useMemo(
    () => [
      ...view.elements.keys(),
      ...view.strokes.keys(),
      ...view.comments.keys(),
    ],
    [view.comments, view.elements, view.strokes],
  );
  const comments = useMemo(
    () =>
      [...view.comments.values()].sort(
        (left, right) =>
          left.createdAt - right.createdAt ||
          (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
      ),
    [view.comments],
  );
  const zones = useMemo(
    () => [...view.zones.values()].sort(compareZOrder),
    [view.zones],
  );
  const arrows = useMemo(
    () => selectVisibleArrows(view.arrows.values()),
    [view.arrows],
  );

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const world = worldRef.current;
    if (!stage || !world) return;
    const viewport = new ViewportController(
      stage,
      world,
      ui.getState().viewport,
      (value) => ui.setState({ viewport: value }),
    );
    viewportRef.current = viewport;
    const resize = new ResizeObserver((entries) => {
      const changed = new Set<string>();
      for (const { target } of entries) {
        const id = ids.current.get(target);
        if (id) changed.add(id);
      }
      if (changed.size) redrawArrows.current?.(changed);
    });
    observer.current = resize;
    for (const node of nodes.current.values()) resize.observe(node);
    return () => {
      resize.disconnect();
      observer.current = undefined;
      viewport.destroy();
      viewportRef.current = null;
      gestureRef.current = undefined;
    };
  }, [ui]);

  useEffect(() => {
    if (!presence || !cursorsRef.current) return;
    const overlay = new CursorOverlay(cursorsRef.current, presence);
    return () => overlay.destroy();
  }, [presence]);

  useEffect(() => {
    const active = gestureRef.current;
    if (tool === "pen" || active?.kind !== "pen") return;
    gestureRef.current = undefined;
    const stage = stageRef.current;
    if (stage?.hasPointerCapture(active.pointerId)) {
      stage.releasePointerCapture(active.pointerId);
    }
    penPreview.current?.setAttribute("d", "");
  }, [tool]);

  const registerNote = useCallback((id: string, node: HTMLElement | null) => {
    const previous = nodes.current.get(id);
    if (previous) {
      observer.current?.unobserve(previous);
      ids.current.delete(previous);
    }
    if (node) {
      nodes.current.set(id, node);
      ids.current.set(node, id);
      observer.current?.observe(node);
    } else {
      nodes.current.delete(id);
    }
  }, []);

  const registerZone = useCallback((id: string, node: HTMLElement | null) => {
    if (node) zoneNodes.current.set(id, node);
    else zoneNodes.current.delete(id);
  }, []);
  const registerStroke = useCallback((id: string, node: SVGGElement | null) => {
    if (node) strokeNodes.current.set(id, node);
    else strokeNodes.current.delete(id);
  }, []);
  const registerComment = useCallback(
    (id: string, node: HTMLElement | null) => {
      if (node) commentNodes.current.set(id, node);
      else commentNodes.current.delete(id);
    },
    [],
  );

  function commentBox({ id, x, y }: Point & { id: string }): Box {
    const node = commentNodes.current.get(id);
    return { x, y, w: node?.offsetWidth ?? 0, h: node?.offsetHeight ?? 0 };
  }

  const boxFor = useCallback(
    (id: string): ArrowEndpoint | undefined => {
      const element = view.elements.get(id);
      if (!element) return;
      const gesture = gestureRef.current;
      const group =
        gesture?.kind === "group" ? gesture.current.get(id) : undefined;
      const bounds =
        gesture &&
        (gesture.kind === "move" || gesture.kind === "resize") &&
        gesture.root === "elements" &&
        gesture.id === id
          ? gesture.current
          : element;
      const { x, y } = group ?? bounds;
      const { w, h } = bounds;
      return {
        x,
        y,
        w,
        h: Math.max(h, nodes.current.get(id)?.offsetHeight ?? 0),
        type: element.type,
      };
    },
    [view.elements],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const target = event.target;
      if (
        undo.isEditing ||
        (target instanceof HTMLElement &&
          target.closest(
            "dialog, input, textarea, [contenteditable='plaintext-only']",
          ))
      )
        return;
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (key === "a" && !canSelectText) {
          event.preventDefault();
          ui.setState({
            tool: "select",
            selected: selectObjects(selectableIds),
            arrowStart: undefined,
          });
        }
        const selected = ui.getState().selected;
        if (canEdit && key === "d" && selected?.kind === "objects") {
          event.preventDefault();
          onDuplicate(selected.ids);
        }
        if (canEdit && (key === "z" || key === "y")) {
          event.preventDefault();
          if (key === "y" || event.shiftKey) undo.redo();
          else undo.undo();
        }
        return;
      }
      if (key === " " && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        spacePressed.current = true;
        return;
      }
      if (key === "escape") {
        ui.setState({
          tool: "select",
          selected: undefined,
          arrowStart: undefined,
          editing: undefined,
          commentDraft: undefined,
        });
        return;
      }
      const current = ui.getState().selected;
      if (canDelete && current && (key === "delete" || key === "backspace")) {
        event.preventDefault();
        deleteSelection(doc, undo, current);
        ui.setState({ selected: undefined, arrowStart: undefined });
        return;
      }
      const next = keys.get(key);
      if (next && (canEdit || next === "select" || next === "hand")) {
        event.preventDefault();
        ui.setState({ tool: next, arrowStart: undefined });
      }
    }

    function releaseSpace(event: KeyboardEvent): void {
      if (event.key === " ") spacePressed.current = false;
    }
    function clearSpace(): void {
      spacePressed.current = false;
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", releaseSpace);
    window.addEventListener("blur", clearSpace);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", releaseSpace);
      window.removeEventListener("blur", clearSpace);
    };
  }, [
    canDelete,
    canEdit,
    canSelectText,
    doc,
    onDuplicate,
    selectableIds,
    ui,
    undo,
  ]);

  function onStagePress(event: PointerEvent<HTMLDivElement>): void {
    const viewport = viewportRef.current;
    if (!viewport || gestureRef.current) return;
    const state = ui.getState();
    if (
      event.button === 1 ||
      (event.button === 0 && (spacePressed.current || state.tool === "hand"))
    ) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        origin: pointAt(event),
        viewport: viewport.value,
      };
      return;
    }
    if (event.button === 0 && state.tool === "pen" && canEdit) {
      if (!roomHasSpace(doc, objectLimit)) {
        ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const pen = new PenController(viewport.screenToWorld(pointAt(event)));
      gestureRef.current = {
        kind: "pen",
        pointerId: event.pointerId,
        pen,
        color: state.penColor,
      };
      penPreview.current?.setAttribute(
        "transform",
        `translate(${pen.origin.x} ${pen.origin.y})`,
      );
      ui.setState({ selected: undefined });
      return;
    }
    if (event.button === 0 && state.tool === "comment" && canEdit) {
      if (!roomHasSpace(doc, objectLimit)) {
        ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
        return;
      }
      event.preventDefault();
      ui.setState({
        tool: "select",
        selected: undefined,
        commentDraft: viewport.screenToWorld(pointAt(event)),
      });
      return;
    }
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    if (
      canEdit &&
      (state.tool === "note" ||
        state.tool === "rect" ||
        state.tool === "circle" ||
        state.tool === "zone")
    ) {
      const point = viewport.screenToWorld(pointAt(event));
      const tool = state.tool;
      const id =
        tool === "zone"
          ? addZone(doc, undo, point, objectLimit)
          : addElement(
              doc,
              undo,
              point,
              identity,
              objectLimit,
              tool === "note" ? "sticky" : tool,
            );
      if (!id) ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
      else
        ui.setState({
          tool: "select",
          selected:
            tool === "zone" ? { kind: "zone", id } : selectObjects([id]),
        });
    } else {
      ui.setState({ selected: undefined, arrowStart: undefined });
      if (state.tool === "select") {
        const origin = pointAt(event);
        gestureRef.current = {
          kind: "marquee",
          pointerId: event.pointerId,
          origin,
          worldOrigin: viewport.screenToWorld(origin),
          selection: undefined,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }
  }

  const beginObjectGesture = useCallback(
    (
      root: ObjectRoot,
      id: string,
      box: (Box & { type?: ElementType }) | undefined,
      event: PointerEvent,
      corner?: Corner,
    ) => {
      ui.setState({
        selected: root === "zones" ? { kind: "zone", id } : selectObjects([id]),
      });
      const viewport = viewportRef.current;
      if (!canEdit || !viewport || !box) return;
      const { x, y, w, h } = box;
      const original = { x, y, w, h };
      gestureRef.current = {
        kind: corner ? "resize" : "move",
        root,
        shape: box.type ?? "zone",
        id,
        pointerId: event.pointerId,
        origin: pointAt(event),
        original,
        current: original,
        zoom: viewport.value.zoom,
        corner,
        moved: false,
      };
    },
    [canEdit, ui],
  );

  const beginGroupGesture = useCallback(
    (ids: ReadonlySet<string>, event: PointerEvent) => {
      const viewport = viewportRef.current;
      if (!canEdit || !viewport) return;
      const { elements, strokes, comments } = gestureView.current;
      const original = new Map<string, Point>();
      for (const id of ids) {
        const object = elements.get(id) ?? strokes.get(id) ?? comments.get(id);
        if (object) original.set(id, { x: object.x, y: object.y });
      }
      gestureRef.current = {
        kind: "group",
        pointerId: event.pointerId,
        origin: pointAt(event),
        zoom: viewport.value.zoom,
        moved: false,
        ids,
        original,
        current: new Map(original),
      };
    },
    [canEdit],
  );

  const onElementPress = useCallback(
    (id: string, event: PointerEvent<HTMLElement>, corner?: Corner) => {
      if (event.button !== 0 || spacePressed.current || gestureRef.current)
        return;
      const state = ui.getState();
      if (state.tool !== "select" && state.tool !== "arrow") return;
      event.stopPropagation();

      if (state.tool === "arrow") {
        if (!canEdit) return;
        if (!state.arrowStart) {
          ui.setState({ arrowStart: id, selected: selectObjects([id]) });
          return;
        }
        if (state.arrowStart === id) {
          ui.setState({ toast: "请选择另一个对象" });
          return;
        }
        if (!roomHasSpace(doc, objectLimit)) {
          ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
          return;
        }
        const connection = addArrow(
          doc,
          undo,
          state.arrowStart,
          id,
          objectLimit,
        );
        if (connection)
          ui.setState({
            tool: "select",
            arrowStart: undefined,
            selected: { kind: "arrow", id: connection },
          });
        else ui.setState({ toast: "两个对象已有同向连线" });
        return;
      }

      const selected =
        state.selected?.kind === "objects" ? state.selected.ids : undefined;
      if (event.shiftKey) {
        toggleObjectSelection(ui, id);
        return;
      }
      if (!corner && selected && selected.size > 1 && selected.has(id)) {
        beginGroupGesture(selected, event);
        return;
      }
      beginObjectGesture(
        "elements",
        id,
        gestureView.current.elements.get(id),
        event,
        corner,
      );
    },
    [
      beginGroupGesture,
      beginObjectGesture,
      canEdit,
      doc,
      objectLimit,
      ui,
      undo,
    ],
  );

  const onZonePress = useCallback(
    (id: string, event: PointerEvent<HTMLElement>, corner?: Corner) => {
      if (
        event.button !== 0 ||
        spacePressed.current ||
        gestureRef.current ||
        ui.getState().tool !== "select"
      )
        return;
      event.stopPropagation();
      if (event.shiftKey) return;
      beginObjectGesture("zones", id, view.zones.get(id), event, corner);
    },
    [beginObjectGesture, ui, view.zones],
  );

  function onStrokeSelect(id: string, shift: boolean): void {
    if (ui.getState().tool !== "select") return;
    if (shift) toggleObjectSelection(ui, id);
    else ui.setState({ selected: selectObjects([id]) });
  }

  function onFreeObjectPress(id: string, event: PointerEvent): void {
    const state = ui.getState();
    if (
      event.button !== 0 ||
      spacePressed.current ||
      gestureRef.current ||
      state.tool !== "select"
    )
      return;
    event.stopPropagation();
    if (event.shiftKey) {
      toggleObjectSelection(ui, id);
      return;
    }
    const selected =
      state.selected?.kind === "objects" ? state.selected.ids : undefined;
    const ids = selected?.has(id) ? selected : new Set([id]);
    if (ids !== selected) ui.setState({ selected: selectObjects(ids) });
    beginGroupGesture(ids, event);
  }

  function paintGesture(gesture: ObjectGesture, box: Box): void {
    if (gesture.root === "zones") {
      const node = zoneNodes.current.get(gesture.id);
      if (node) paintZone(node, box);
      return;
    }
    const node = nodes.current.get(gesture.id);
    if (node) paintElement(node, box, gesture.shape === "sticky");
    redrawArrows.current?.(gesture.id);
  }

  function paintGroup(
    positions: ReadonlyMap<string, Point>,
    affected: ReadonlySet<string>,
  ): void {
    for (const [id, { x, y }] of positions) {
      const node = nodes.current.get(id) ?? commentNodes.current.get(id);
      if (node) node.style.transform = `translate(${x}px, ${y}px)`;
      else
        strokeNodes.current
          .get(id)
          ?.setAttribute("transform", `translate(${x} ${y})`);
    }
    redrawArrows.current?.(affected);
  }

  function finishPen(gesture: PenGesture, commit: boolean): void {
    penPreview.current?.setAttribute("d", "");
    if (!commit || !canEdit || gesture.pen.points.length < 4) return;
    const { origin, points, full } = gesture.pen;
    if (!addStroke(doc, undo, origin, points, gesture.color, objectLimit)) {
      ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
    } else if (full) {
      ui.setState({ toast: "笔迹已达到 1000 个采样点" });
    }
  }

  function onMove(event: PointerEvent<HTMLDivElement>): void {
    const viewport = viewportRef.current;
    if (presence && viewport)
      presence.setCursor(viewport.screenToWorld(pointAt(event)));
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.kind === "pen") {
      if (!viewport) return;
      const samples = event.nativeEvent.getCoalescedEvents?.();
      let changed = false;
      for (const sample of samples?.length ? samples : [event]) {
        changed =
          gesture.pen.sample(viewport.screenToWorld(pointAt(sample))) ||
          changed;
        if (gesture.pen.full) break;
      }
      if (changed)
        penPreview.current?.setAttribute("d", strokePath(gesture.pen.points));
      if (gesture.pen.full) {
        gestureRef.current = undefined;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        finishPen(gesture, true);
      }
      return;
    }
    const dx = event.clientX - gesture.origin.x;
    const dy = event.clientY - gesture.origin.y;
    if (gesture.kind === "pan") {
      viewportRef.current?.pan(
        gesture.viewport.x + dx,
        gesture.viewport.y + dy,
      );
      return;
    }
    if (gesture.kind === "marquee") {
      if (!viewport || (!gesture.selection && Math.hypot(dx, dy) < 3)) return;
      gesture.selection = marqueeBounds(
        gesture.worldOrigin,
        viewport.screenToWorld(pointAt(event)),
      );
      if (marqueeRef.current)
        paintMarquee(marqueeRef.current, gesture.selection);
      return;
    }
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.moved = true;
    }
    if (gesture.kind === "group") {
      let minDx = -Infinity;
      let maxDx = Infinity;
      let minDy = -Infinity;
      let maxDy = Infinity;
      for (const { x, y } of gesture.original.values()) {
        minDx = Math.max(minDx, WORLD_MIN - x);
        maxDx = Math.min(maxDx, WORLD_MAX - x);
        minDy = Math.max(minDy, WORLD_MIN - y);
        maxDy = Math.min(maxDy, WORLD_MAX - y);
      }
      const groupDx = clamp(dx / gesture.zoom, minDx, maxDx);
      const groupDy = clamp(dy / gesture.zoom, minDy, maxDy);
      for (const [id, box] of gesture.original) {
        gesture.current.set(id, {
          ...box,
          x: box.x + groupDx,
          y: box.y + groupDy,
        });
      }
      paintGroup(gesture.current, gesture.ids);
      return;
    }
    const original = gesture.original;
    gesture.current = gesture.corner
      ? resizeObject(
          original,
          dx / gesture.zoom,
          dy / gesture.zoom,
          gesture.corner,
          gesture.shape,
        )
      : {
          ...original,
          x: clamp(original.x + dx / gesture.zoom, WORLD_MIN, WORLD_MAX),
          y: clamp(original.y + dy / gesture.zoom, WORLD_MIN, WORLD_MAX),
        };
    paintGesture(gesture, gesture.current);
  }

  function finishGesture(
    event: PointerEvent<HTMLDivElement>,
    commit: boolean,
  ): void {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (gesture.kind === "pen") {
      finishPen(gesture, commit);
      return;
    }
    if (gesture.kind === "marquee") {
      if (marqueeRef.current) paintMarquee(marqueeRef.current);
      const selection = gesture.selection;
      if (commit && selection) {
        const hit = elements.flatMap(({ id }) => {
          const box = boxFor(id);
          return box && intersects(selection, box) ? [id] : [];
        });
        for (const stroke of strokes) {
          if (intersects(selection, strokeBounds(stroke))) hit.push(stroke.id);
        }
        for (const comment of comments) {
          if (intersects(selection, commentBox(comment))) hit.push(comment.id);
        }
        ui.setState({ selected: selectObjects(hit) });
      }
      return;
    }
    if (gesture.kind === "pan" || !gesture.moved) return;
    if (gesture.kind === "group") {
      const restored = new Map<string, Point>();
      for (const id of gesture.ids) {
        const object =
          view.elements.get(id) ??
          view.strokes.get(id) ??
          view.comments.get(id);
        if (object) restored.set(id, object);
      }
      paintGroup(restored, gesture.ids);
      if (commit && canEdit)
        moveObjects(doc, undo, gesture.current, gesture.original);
      return;
    }
    const object = (gesture.root === "zones" ? view.zones : view.elements).get(
      gesture.id,
    );
    if (!object) return;
    // Clear the pointer preview even when the committed fields already match.
    paintGesture(gesture, object);
    if (commit && canEdit) {
      updateObjectGeometry(
        doc,
        undo,
        gesture.root,
        gesture.id,
        gesture.original,
        gesture.current,
      );
    }
  }

  const editElement = useCallback(
    (id: string) => {
      if (ui.getState().tool === "select") {
        ui.setState({
          selected: selectObjects([id]),
          editing: { root: "elements", id },
        });
      }
    },
    [ui],
  );
  const editZone = useCallback(
    (id: string) => {
      if (ui.getState().tool === "select") {
        ui.setState({
          selected: { kind: "zone", id },
          editing: { root: "zones", id },
        });
      }
    },
    [ui],
  );
  const finishEdit = useCallback(
    () => ui.setState({ editing: undefined }),
    [ui],
  );
  const reportLimit = useCallback(
    (type: ElementType) =>
      ui.setState({
        toast:
          type === "sticky"
            ? "便签正文最多 2000 个字符"
            : "图形正文最多 200 个字符",
      }),
    [ui],
  );
  const reportZoneLimit = useCallback(
    () => ui.setState({ toast: "分区标题最多 100 个字符" }),
    [ui],
  );
  const reportArrowLimit = useCallback(
    () => ui.setState({ toast: "连线标签最多 100 个字符" }),
    [ui],
  );
  const reportCommentLimit = useCallback(
    () => ui.setState({ toast: "批注正文最多 2000 个字符" }),
    [ui],
  );
  const editComment = useCallback(
    (id: string) => {
      if (ui.getState().tool === "select") {
        ui.setState({
          selected: selectObjects([id]),
          editing: { root: "comments", id },
        });
      }
    },
    [ui],
  );
  const toggleComment = useCallback(
    (id: string) => {
      const next = new Set(ui.getState().collapsedCommentIds);
      if (!next.delete(id)) next.add(id);
      ui.setState({ collapsedCommentIds: next });
    },
    [ui],
  );
  const removeComment = useCallback(
    (id: string) => {
      if (canDelete)
        deleteSelection(doc, undo, { kind: "objects", ids: new Set([id]) });
    },
    [canDelete, doc, undo],
  );
  function commitDraft(text: string): void {
    if (!canEdit || !commentDraft) return;
    const id = addComment(doc, undo, commentDraft, text, identity, objectLimit);
    if (!id) ui.setState({ toast: `白板已达到 ${objectLimit} 个对象上限` });
    else
      ui.setState({ commentDraft: undefined, selected: selectObjects([id]) });
  }

  return (
    <section className="canvas-workspace">
      <div
        ref={stageRef}
        role="region"
        aria-label="白板画布"
        className={`canvas-viewport tool-${tool}${canSelectText ? " can-select-text" : ""}`}
        onPointerDown={onStagePress}
        onPointerMove={onMove}
        onPointerLeave={() => presence?.setCursor(undefined)}
        onPointerUp={(event) => finishGesture(event, true)}
        onPointerCancel={(event) => finishGesture(event, false)}
        onLostPointerCapture={(event) => finishGesture(event, false)}
      >
        <div ref={worldRef} className="canvas-world">
          <ZonesLayer
            zones={zones}
            selectedId={selected?.kind === "zone" ? selected.id : undefined}
            editingId={editing?.root === "zones" ? editing.id : undefined}
            canEdit={canEdit}
            undo={undo}
            onRegister={registerZone}
            onPress={onZonePress}
            onEdit={editZone}
            onExit={finishEdit}
            onLimit={reportZoneLimit}
          />
          <ArrowsLayer
            arrows={arrows}
            boxFor={boxFor}
            redrawRef={redrawArrows}
            selectedId={selectedArrowId}
            strokeLayer={{
              strokes,
              selectedIds:
                selected?.kind === "objects" ? selected.ids : undefined,
              remoteSelections,
              penColor,
              previewRef: penPreview,
              registerStroke,
              onStrokePress: onFreeObjectPress,
              onStrokeSelect,
            }}
            editingArrow={
              editing?.root === "arrows"
                ? view.arrows.get(editing.id)
                : undefined
            }
            undo={undo}
            canEdit={canEdit}
            onSelect={(id, shift) => {
              if (tool !== "select" || spacePressed.current) return false;
              if (!shift) ui.setState({ selected: { kind: "arrow", id } });
              return true;
            }}
            onEdit={(id) => {
              if (tool === "select") {
                ui.setState({
                  selected: { kind: "arrow", id },
                  editing: { root: "arrows", id },
                });
              }
            }}
            onExit={finishEdit}
            onLimit={reportArrowLimit}
          />
          <ElementsLayer
            elements={elements}
            reactions={reactions}
            clientId={identity.clientId}
            onReact={onReact}
            selectedIds={
              selected?.kind === "objects" ? selected.ids : undefined
            }
            arrowStart={arrowStart}
            editingId={editing?.root === "elements" ? editing.id : undefined}
            canEdit={canEdit}
            remoteSelections={remoteSelections}
            undo={undo}
            onRegister={registerNote}
            onPress={onElementPress}
            onEdit={editElement}
            onExit={finishEdit}
            onLimit={reportLimit}
          />
          <CommentsLayer
            comments={comments}
            draft={commentDraft}
            collapsedIds={collapsedIds}
            selectedIds={
              selected?.kind === "objects" ? selected.ids : undefined
            }
            editingId={editing?.root === "comments" ? editing.id : undefined}
            canEdit={canEdit}
            canDelete={canDelete}
            undo={undo}
            remoteSelections={remoteSelections}
            register={registerComment}
            onPress={onFreeObjectPress}
            onEdit={editComment}
            onDelete={removeComment}
            onToggle={toggleComment}
            onExit={finishEdit}
            onLimit={reportCommentLimit}
            onDraftCommit={commitDraft}
            onDraftCancel={() => ui.setState({ commentDraft: undefined })}
          />
          <div className="world-layer-pane layer-awareness" aria-hidden="true">
            <div ref={cursorsRef} className="world-layer-pane" />
            {bursts.map((burst) => {
              const element = view.elements.get(burst.elementId);
              if (!element) return null;
              return (
                <span
                  key={burst.id}
                  className="reaction-burst-position"
                  ref={(node) => {
                    if (node)
                      node.style.transform = `translate(${element.x + element.w / 2}px, ${element.y + 18}px)`;
                  }}
                >
                  <span
                    className="reaction-burst"
                    onAnimationEnd={() => onBurstEnd(burst.id)}
                  >
                    {burst.emoji}
                  </span>
                </span>
              );
            })}
            <div ref={marqueeRef} className="selection-marquee" hidden />
          </div>
        </div>
      </div>
      <div className="zoom-controls" role="group" aria-label="视口缩放">
        <ShortcutsModal />
        <button
          type="button"
          aria-label="缩小"
          onClick={() => viewportRef.current?.zoomBy(-VIEWPORT_ZOOM.buttonStep)}
        >
          −
        </button>
        <button
          type="button"
          aria-label="自适应全览"
          onClick={() =>
            viewportRef.current?.fit([
              ...zones,
              ...elements.flatMap(({ id }) => boxFor(id) ?? []),
              ...strokes.map(strokeBounds),
              ...comments.map(commentBox),
            ])
          }
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          aria-label="放大"
          onClick={() => viewportRef.current?.zoomBy(VIEWPORT_ZOOM.buttonStep)}
        >
          ＋
        </button>
      </div>
    </section>
  );
}
