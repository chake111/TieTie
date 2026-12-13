import * as Y from "yjs";
import { getRoomRoots, type RoomRoots } from "@tietie/shared";

const HISTORY_LIMIT = 100;
const TEXT_CAPTURE_MS = 500;

export type TextTarget =
  | { readonly root: "meta" }
  | {
      readonly root: "zones" | "elements" | "arrows" | "comments";
      readonly id: string;
    };

export interface TextEditSession {
  readonly text: Y.Text;
  change(mutate: (text: Y.Text) => void): boolean;
  undo(): boolean;
  redo(): boolean;
  finish(): void;
}

type HistoryEntry =
  | {
      readonly kind: "canvas";
      readonly elementId?: string;
      readonly manager: Y.UndoManager;
    }
  | {
      readonly kind: "text";
      readonly manager: Y.UndoManager;
      readonly target: TextTarget;
    };

interface ActiveSession {
  readonly target: TextTarget;
  readonly text: Y.Text;
  readonly initialText: string;
  readonly manager: Y.UndoManager;
  readonly origin: symbol;
  readonly onTargetRemoved: (() => void) | undefined;
  readonly observe: (event: Y.YTextEvent, transaction: Y.Transaction) => void;
  hadRemoteEdit: boolean;
}

type Direction = "undo" | "redo";

export class UndoController {
  readonly #doc: Y.Doc;
  readonly #roots: RoomRoots;
  readonly #scope;
  readonly #undo: HistoryEntry[] = [];
  readonly #redo: HistoryEntry[] = [];
  #active: ActiveSession | undefined;
  #draft?: { id: string; entries: HistoryEntry[] };
  #sequence = 0;
  #destroyed = false;

  constructor(doc: Y.Doc) {
    this.#doc = doc;
    this.#roots = getRoomRoots(doc);
    const { meta, zones, elements, arrows, strokes, comments } = this.#roots;
    this.#scope = [meta, zones, elements, arrows, strokes, comments];
    doc.on("afterTransaction", this.#onAfterTransaction);
  }

  get isEditing(): boolean {
    return this.#active !== undefined;
  }

  get canUndoText() {
    return this.#active?.manager.canUndo() ?? false;
  }
  get canRedoText() {
    return this.#active?.manager.canRedo() ?? false;
  }
  undoText() {
    this.#active?.manager.undo();
  }
  redoText() {
    this.#active?.manager.redo();
  }

  get undoCount(): number {
    return this.#undo.length;
  }

  get redoCount(): number {
    return this.#redo.length;
  }

  performCanvasAction(
    change: () => void,
    {
      preserveTextEdit = false,
      elementId,
    }: { preserveTextEdit?: boolean; elementId?: string } = {},
  ): boolean {
    if (this.#destroyed) return false;
    // Formatting has its own undo step. Keep the editor's text history active.
    if (!preserveTextEdit) this.exitTextEdit();
    const origin = Symbol(`canvas-op-${++this.#sequence}`);
    const manager = new Y.UndoManager(this.#scope, {
      captureTimeout: 0,
      trackedOrigins: new Set([origin]),
    });
    let recorded: boolean;
    try {
      this.#doc.transact(change, origin);
    } finally {
      manager.removeTrackedOrigin(origin);
      recorded = manager.canUndo();
      if (recorded) this.#record({ kind: "canvas", manager, elementId });
      else manager.destroy();
    }
    return recorded;
  }

  // Defer only this new note's history until its first editor closes.
  // Cancelling leaves both prior stacks intact, including redo.
  beginNoteDraft(id: string) {
    this.commitNoteDraft();
    this.#draft = { id, entries: [] };
  }

  commitNoteDraft() {
    const draft = this.#draft;
    if (!draft) return;
    this.#draft = undefined;
    for (const entry of draft.entries) this.#record(entry);
  }

  discardEmptyNote(id: string): void {
    if (this.#draft?.id !== id) return;
    const note = this.#roots.elements.get(id);
    const text = note?.get("text");
    if (
      note?.get("type") !== "sticky" ||
      !(text instanceof Y.Text) ||
      text.toString().trim()
    )
      return;
    this.exitTextEdit(true);
    for (const entry of this.#draft.entries) entry.manager.destroy();
    this.#draft = undefined;
    this.#roots.elements.delete(id);
  }

  enterTextEdit(
    target: TextTarget,
    onTargetRemoved?: () => void,
  ): TextEditSession | undefined {
    if (this.#destroyed) return undefined;
    this.exitTextEdit();
    const text = this.#resolve(target);
    if (!text) return undefined;
    const origin = Symbol(`text-sess-${++this.#sequence}`);
    const active: ActiveSession = {
      target,
      text,
      initialText: text.toString(),
      manager: new Y.UndoManager(this.#scope, {
        captureTimeout: TEXT_CAPTURE_MS,
        trackedOrigins: new Set([origin]),
      }),
      origin,
      onTargetRemoved,
      observe: (_event, transaction) => {
        if (!transaction.local) active.hadRemoteEdit = true;
      },
      hadRemoteEdit: false,
    };
    this.#active = active;
    text.observe(active.observe);
    return {
      text,
      change: (mutate) => {
        if (this.#active !== active) return false;
        this.#doc.transact(() => mutate(text), origin);
        return true;
      },
      undo: () => this.#active === active && active.manager.undo() !== null,
      redo: () => this.#active === active && active.manager.redo() !== null,
      finish: () => {
        if (this.#active === active) this.exitTextEdit();
      },
    };
  }

  exitTextEdit(forceDiscard = false): void {
    const active = this.#active;
    if (!active) return;
    this.#active = undefined;
    active.text.unobserve(active.observe);
    active.manager.removeTrackedOrigin(active.origin);
    active.manager.clear(false, true);
    if (
      forceDiscard ||
      !active.manager.canUndo() ||
      (!active.hadRemoteEdit && active.text.toString() === active.initialText)
    ) {
      active.manager.destroy();
      return;
    }
    this.#record({
      kind: "text",
      manager: active.manager,
      target: active.target,
    });
  }

  undo(): boolean {
    return this.#apply("undo");
  }

  redo(): boolean {
    return this.#apply("redo");
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.commitNoteDraft();
    this.#doc.off("afterTransaction", this.#onAfterTransaction);
    this.exitTextEdit(true);
    for (const entry of [...this.#undo, ...this.#redo]) entry.manager.destroy();
    this.#undo.length = 0;
    this.#redo.length = 0;
  }

  #onAfterTransaction = (): void => {
    const active = this.#active;
    if (!active || this.#resolve(active.target) === active.text) return;
    this.exitTextEdit(true);
    active.onTargetRemoved?.();
  };

  #resolve(target: TextTarget): Y.Text | undefined {
    if (target.root === "meta") {
      const title = this.#roots.meta.get("title");
      return title instanceof Y.Text ? title : undefined;
    }
    const { root, id } = target;
    // eslint-disable-next-line security/detect-object-injection -- root is a closed union of room containers.
    const container = this.#roots[root];
    const node = container.get(id);
    if (!(node instanceof Y.Map)) return undefined;
    const field =
      root === "zones" ? "title" : root === "arrows" ? "label" : "text";
    const text = node.get(field);
    return text instanceof Y.Text ? text : undefined;
  }

  #record(entry: HistoryEntry): void {
    if (this.#draft) {
      const id =
        entry.kind === "canvas"
          ? entry.elementId
          : entry.target.root === "elements"
            ? entry.target.id
            : undefined;
      if (id === this.#draft.id) {
        this.#draft.entries.push(entry);
        return;
      }
      this.commitNoteDraft();
    }
    for (const discarded of this.#redo) discarded.manager.destroy();
    this.#redo.length = 0;
    this.#undo.push(entry);
    if (this.#undo.length > HISTORY_LIMIT)
      this.#undo.shift()?.manager.destroy();
  }

  #apply(direction: Direction): boolean {
    if (this.#destroyed) return false;
    const active = this.#active;
    if (active) return this.#step(active.manager, direction);
    const from = direction === "undo" ? this.#undo : this.#redo;
    const to = direction === "undo" ? this.#redo : this.#undo;
    for (let entry = from.pop(); entry; entry = from.pop()) {
      if (this.#applyEntry(entry, direction)) {
        to.push(entry);
        return true;
      }
      entry.manager.destroy();
    }
    return false;
  }

  #step(manager: Y.UndoManager, direction: Direction): boolean {
    return (direction === "undo" ? manager.undo() : manager.redo()) !== null;
  }

  #applyEntry(entry: HistoryEntry, direction: Direction): boolean {
    if (entry.kind === "canvas") return this.#step(entry.manager, direction);

    const text = this.#resolve(entry.target);
    if (!text) return false;
    const before = text.toString();
    const hasMore = () =>
      direction === "undo" ? entry.manager.canUndo() : entry.manager.canRedo();
    while (hasMore()) {
      if (!this.#step(entry.manager, direction)) break;
    }
    const after = this.#resolve(entry.target);
    return after !== undefined && after.toString() !== before;
  }
}
