import { createStore } from "zustand/vanilla";
import {
  DEFAULT_TOKENS,
  type FontSize,
  type NoteFont,
  type StickyColor,
  type StrokeColor,
} from "@tietie/shared";
import type { SyncStatus } from "../sync/sync-client";
import type { TextTarget } from "../sync/undo-controller";

export type Tool =
  | "select"
  | "hand"
  | "note"
  | "rect"
  | "circle"
  | "zone"
  | "arrow"
  | "pen"
  | "comment";
export type Selection =
  | { kind: "objects"; ids: ReadonlySet<string> }
  | { kind: "zone" | "arrow"; id: string };

export function selectObjects(ids: Iterable<string>): Selection | undefined {
  const selected = new Set(ids);
  return selected.size ? { kind: "objects", ids: selected } : undefined;
}
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface RoomUi {
  tool: Tool;
  penColor: StrokeColor;
  stickyColor: StickyColor;
  stickyFont: FontSize;
  stickyTypeface: NoteFont;
  commentDraft: { x: number; y: number } | undefined;
  collapsedCommentIds: ReadonlySet<string>;
  selected: Selection | undefined;
  arrowStart: string | undefined;
  editing: (TextTarget & { fresh?: boolean }) | undefined;
  viewport: Viewport;
  status: SyncStatus | undefined;
  toast: string | undefined;
}

export function createRoomUiStore() {
  return createStore<RoomUi>(() => ({
    tool: "select",
    penColor: DEFAULT_TOKENS.penColor,
    stickyColor: DEFAULT_TOKENS.stickyColor,
    stickyFont: DEFAULT_TOKENS.fontSize,
    stickyTypeface: "sans",
    commentDraft: undefined,
    collapsedCommentIds: new Set<string>(),
    selected: undefined,
    arrowStart: undefined,
    editing: undefined,
    viewport: { x: 0, y: 0, zoom: 1 },
    status: undefined,
    toast: undefined,
  }));
}

export type RoomUiStore = ReturnType<typeof createRoomUiStore>;

export function chooseTool(ui: RoomUiStore, tool: Tool): void {
  const keepSelection = tool === "select" || tool === "hand";
  ui.setState({
    tool,
    arrowStart: undefined,
    ...(keepSelection ? {} : { selected: undefined }),
  });
}
