import { createStore } from "zustand/vanilla";
import type { SyncStatus } from "../sync/sync-client";
import type { TextTarget } from "../sync/undo-controller";

export type Tool =
  "select" | "hand" | "note" | "rect" | "circle" | "zone" | "arrow";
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
  selected: Selection | undefined;
  arrowStart: string | undefined;
  editing: TextTarget | undefined;
  viewport: Viewport;
  status: SyncStatus | undefined;
  toast: string | undefined;
}

export function createRoomUiStore() {
  return createStore<RoomUi>(() => ({
    tool: "select",
    selected: undefined,
    arrowStart: undefined,
    editing: undefined,
    viewport: { x: 0, y: 0, zoom: 1 },
    status: undefined,
    toast: undefined,
  }));
}

export type RoomUiStore = ReturnType<typeof createRoomUiStore>;
