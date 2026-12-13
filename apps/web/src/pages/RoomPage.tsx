import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type * as Y from "yjs";
import {
  getRoomRoots,
  MAX_OBJECTS_SOFT_CAP,
  normalizeRoom,
  normalizeTitle,
  selectVisibleArrows,
  UNTITLED_BOARD,
  type ArrowStyle,
  type NormalizedRoom,
  type ReactionEmoji,
  type FontSize,
  type ShapeColor,
  type StrokeColor,
  type ZoneColor,
} from "@tietie/shared";
import { CanvasStage } from "../canvas/CanvasStage";
import { boardCover } from "../store/board-cover";
import {
  changeArrowAppearance,
  changeElementFontSize,
  changeNoteFont,
  changeObjectColor,
  deleteSelection,
} from "../canvas/actions";
import { BottomToolbar } from "../components/BottomToolbar";
import { BoardIcon } from "../components/BoardIcon";
import {
  STROKE_SWATCHES,
  QuickActionBar,
  SHAPE_SWATCHES,
  STICKY_SWATCHES,
  ZONE_SWATCHES,
} from "../components/QuickActionBar";
import { StatusBanner } from "../components/StatusBanner";
import { ReactionButtons } from "../components/ReactionButtons";
import { Toast } from "../components/Toast";
import { TopBar } from "../components/TopBar";
import {
  identityStore,
  rememberRoom,
  renameIdentity,
  updateCover,
  updateRecentTitle,
} from "../store/identity-store";
import { createRoomUiStore, selectObjects } from "../store/ui-store";
import { RoomAwareness, type OnlineMember } from "../sync/awareness";
import { duplicateObjects } from "../sync/duplicate";
import {
  ReactionsIndex,
  toggleReaction,
  type ReactionBurst,
  type ReactionDirectory,
} from "../sync/reactions-index";
import { SyncClient } from "../sync/sync-client";
import { UndoController } from "../sync/undo-controller";
import { NotFoundPage } from "./NotFoundPage";
import { roomSocketUrl, roomStorageNotice } from "./room-links";

interface Room {
  doc: Y.Doc;
  undo: UndoController;
  view: NormalizedRoom;
}
const MAX_REACTION_BURSTS = 48;

export function RoomPage({
  roomId,
  navigate,
}: {
  roomId: string;
  navigate(path: string): void;
}) {
  const [ui] = useState(createRoomUiStore);
  const [room, setRoom] = useState<Room>();
  const [error, setError] = useState<"missing" | "unavailable">();
  const [initialTitle, setInitialTitle] = useState(UNTITLED_BOARD);
  const [storageNotice, setStorageNotice] = useState<string>();
  const [objectLimit, setObjectLimit] = useState(MAX_OBJECTS_SOFT_CAP);
  const [inviteTrigger, setInviteTrigger] = useState<HTMLButtonElement>();
  const [presence, setPresence] = useState<RoomAwareness>();
  const [members, setMembers] = useState<readonly OnlineMember[]>([]);
  const [reactions, setReactions] = useState<ReactionDirectory>(
    () => new Map(),
  );
  const [bursts, setBursts] = useState<readonly ReactionBurst[]>([]);
  const clientRef = useRef<SyncClient | null>(null);
  const identity = useStore(identityStore, (state) => state.identity);
  const status = useStore(ui, (state) => state.status);
  const selected = useStore(ui, (state) => state.selected);
  const editing = useStore(ui, (state) => state.editing);
  const toast = useStore(ui, (state) => state.toast);
  const loadedTitle = status?.hasLoadedSnapshot ? room?.view.title : undefined;
  useEffect(() => {
    if (loadedTitle !== undefined) updateRecentTitle(roomId, loadedTitle);
  }, [loadedTitle, roomId]);

  const loadedView = status?.hasLoadedSnapshot ? room?.view : undefined;
  const pendingCover = useRef<NormalizedRoom | undefined>(undefined);
  const flushCover = useCallback(() => {
    if (pendingCover.current)
      updateCover(roomId, boardCover(pendingCover.current));
    pendingCover.current = undefined;
  }, [roomId]);
  useEffect(() => {
    window.addEventListener("pagehide", flushCover);
    return () => {
      window.removeEventListener("pagehide", flushCover);
      flushCover();
    };
  }, [flushCover]);
  useEffect(() => {
    if (!loadedView) return;
    pendingCover.current = loadedView;
    const timer = window.setTimeout(flushCover, 850);
    return () => window.clearTimeout(timer);
  }, [flushCover, loadedView]);

  useEffect(() => {
    const abort = new AbortController();
    let release = () => {};
    let client: SyncClient | undefined;
    let awareness: RoomAwareness | undefined;
    let unsubscribeIdentity: (() => void) | undefined;
    let unsubscribeSelection: (() => void) | undefined;
    let initialMembers: readonly OnlineMember[] | undefined;
    let nextBurstId = 0;

    function bind(doc: Y.Doc): void {
      release();
      const roots = getRoomRoots(doc);
      const undo = new UndoController(doc);
      const unsubscribeDraft = ui.subscribe((next, prev) => {
        if (prev.editing?.fresh && next.editing !== prev.editing)
          undo.commitNoteDraft();
      });
      const index = new ReactionsIndex(doc, (snapshot, added) => {
        if (abort.signal.aborted) return;
        setReactions(snapshot);
        if (client?.status.hasLoadedSnapshot && added.length) {
          const current = added
            .slice(-MAX_REACTION_BURSTS)
            .map(({ elementId, emoji }) => ({
              id: ++nextBurstId,
              elementId,
              emoji,
            }));
          setBursts((previous) =>
            [...previous, ...current].slice(-MAX_REACTION_BURSTS),
          );
        }
      });
      setReactions(index.snapshot);
      setBursts([]);
      function updateView(transaction?: Y.Transaction): void {
        // A new peer's empty sync reply still fires afterTransaction.
        // The initial call has no transaction and must build the view.
        if (abort.signal.aborted || transaction?.changed.size === 0) return;
        const view = normalizeRoom(roots);
        const draft = ui.getState().editing;
        if (
          draft?.root === "elements" &&
          draft.fresh &&
          transaction &&
          !transaction.local
        ) {
          const note = roots.elements.get(draft.id);
          if (
            !note ||
            Array.from<unknown>(transaction.changedParentTypes.keys()).includes(
              note,
            ) ||
            index.snapshot.has(draft.id) ||
            [...view.arrows.values()].some(
              (edge) => edge.fromId === draft.id || edge.toId === draft.id,
            )
          ) {
            ui.setState({ editing: { root: "elements", id: draft.id } });
          }
        }
        const selected = ui.getState().selected;
        if (selected?.kind === "objects") {
          const remaining = [...selected.ids].filter(
            (id) =>
              view.elements.has(id) ||
              view.strokes.has(id) ||
              view.comments.has(id),
          );
          if (remaining.length !== selected.ids.size) {
            ui.setState({ selected: selectObjects(remaining) });
          }
        }
        setBursts((current) => {
          const remaining = current.filter(({ elementId }) =>
            view.elements.has(elementId),
          );
          return remaining.length === current.length ? current : remaining;
        });
        setRoom({ doc, undo, view });
      }
      doc.on("afterTransaction", updateView);
      release = () => {
        doc.off("afterTransaction", updateView);
        unsubscribeDraft();
        index.destroy();
        undo.destroy();
      };
      updateView();
    }

    async function start(): Promise<void> {
      try {
        const request = { signal: abort.signal };
        const [metadata, config] = await Promise.all([
          fetch(`/api/rooms/${roomId}`, request),
          fetch("/api/config", request),
        ]);
        if (abort.signal.aborted) return;
        if (metadata.status === 404) {
          setError("missing");
          return;
        }
        if (!metadata.ok || !config.ok) throw new Error("Room unavailable");
        const info: { title?: unknown } = await metadata.json();
        const instance: { maxObjectsSoftCap?: unknown } = await config.json();
        if (abort.signal.aborted) return;
        const title = normalizeTitle(info.title);
        setInitialTitle(title);
        setStorageNotice(roomStorageNotice(instance));
        rememberRoom(roomId, title);
        if (
          typeof instance.maxObjectsSoftCap === "number" &&
          Number.isSafeInteger(instance.maxObjectsSoftCap) &&
          instance.maxObjectsSoftCap > 0
        ) {
          setObjectLimit(instance.maxObjectsSoftCap);
        }

        awareness = new RoomAwareness(
          identityStore.getState().identity,
          (payload) => client?.sendAwareness(payload),
          (next) => {
            if (abort.signal.aborted) return;
            // The gateway replays one full state per peer before the first board snapshot.
            if (
              client?.status.state === "CONNECTED" &&
              !client.status.hasLoadedSnapshot
            ) {
              initialMembers = next;
              return;
            }
            // A peer may keep typing after their selection disappears offline.
            const draft = ui.getState().editing;
            if (
              draft?.root === "elements" &&
              draft.fresh &&
              next.some((member) => member.selectedIds.includes(draft.id))
            ) {
              ui.setState({ editing: { root: "elements", id: draft.id } });
            }
            setMembers(next);
          },
          (frame) => client?.sendCursor(frame) ?? false,
        );
        setPresence(awareness);
        unsubscribeIdentity = identityStore.subscribe((next, before) => {
          if (next.identity !== before.identity)
            awareness?.setIdentity(next.identity);
        });
        unsubscribeSelection = ui.subscribe((next, before) => {
          if (next.selected !== before.selected) {
            const selected = next.selected;
            awareness?.setSelection(
              selected?.kind === "objects"
                ? [...selected.ids]
                : selected
                  ? [selected.id]
                  : [],
            );
          }
        });
        client = new SyncClient({
          url: roomSocketUrl(roomId),
          onAwareness: (payload) => awareness?.receive(payload),
          onCursor: (frame) => awareness?.receiveCursor(frame),
          onStatus(next) {
            if (abort.signal.aborted) return;
            // A peer can edit this note while its author is offline.
            // End the cancellation window before clearing remote selections.
            const { editing: draft, status: previous } = ui.getState();
            if (
              draft?.root === "elements" &&
              draft.fresh &&
              previous?.state === "CONNECTED" &&
              next.state !== "CONNECTED"
            ) {
              ui.setState({ editing: { root: draft.root, id: draft.id } });
            }
            awareness?.setConnected(next.state === "CONNECTED");
            if (initialMembers && next.hasLoadedSnapshot)
              setMembers(initialMembers);
            if (next.hasLoadedSnapshot || next.state !== "CONNECTED")
              initialMembers = undefined;
            ui.setState({
              status: next,
              ...(next.state === "REJECTED" || next.isStorageFull
                ? { editing: undefined }
                : {}),
            });
            if (next.issue === "ROOM_NOT_FOUND" && !next.hasLoadedSnapshot)
              setError("missing");
          },
          onRecovery(reason, doc) {
            if (abort.signal.aborted) return;
            ui.setState({
              editing: undefined,
              selected: undefined,
              arrowStart: undefined,
              tool: "select",
              toast:
                reason === "STORAGE_CAPACITY_EXCEEDED"
                  ? "服务存储已满。这批改动未保存，正在重新同步。"
                  : "这批改动未保存，正在重新同步。",
            });
            bind(doc);
          },
        });
        clientRef.current = client;
        bind(client.doc);
        client.start();
      } catch {
        if (!abort.signal.aborted) setError("unavailable");
      }
    }
    void start();

    return () => {
      abort.abort();
      unsubscribeIdentity?.();
      unsubscribeSelection?.();
      awareness?.destroy();
      release();
      client?.destroy();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [roomId, ui]);

  const clearToast = useCallback(() => ui.setState({ toast: undefined }), [ui]);

  const editable = Boolean(
    status?.hasLoadedSnapshot &&
    !status.isStorageFull &&
    status.state !== "REJECTED",
  );
  const deletable = Boolean(
    status?.hasLoadedSnapshot && status.state !== "REJECTED",
  );
  const canSelectText =
    status?.issue === "ROOM_NOT_FOUND" && status.hasLoadedSnapshot;
  const reactTo = useCallback(
    (id: string, emoji: ReactionEmoji) => {
      if (editable && clientRef.current) {
        toggleReaction(clientRef.current.doc, id, identity.clientId, emoji);
      }
    },
    [editable, identity.clientId],
  );
  const finishBurst = useCallback((id: number) => {
    setBursts((previous) => previous.filter((burst) => burst.id !== id));
  }, []);
  const duplicate = useCallback(
    (ids: ReadonlySet<string>) => {
      if (!room || !editable) return;
      const copies = duplicateObjects(
        room.doc,
        room.undo,
        ids,
        identity,
        objectLimit,
      );
      if (!copies)
        ui.setState({ toast: `整批复制会超过 ${objectLimit} 个对象的上限` });
      else if (copies.length) ui.setState({ selected: selectObjects(copies) });
    },
    [editable, identity, objectLimit, room, ui],
  );
  if (error)
    return (
      <NotFoundPage
        roomId={roomId}
        unavailable={error === "unavailable"}
        navigate={navigate}
      />
    );

  const elementId =
    selected?.kind === "objects" && selected.ids.size === 1
      ? selected.ids.values().next().value
      : undefined;
  const element =
    elementId === undefined ? undefined : room?.view.elements.get(elementId);
  const zone =
    selected?.kind === "zone" ? room?.view.zones.get(selected.id) : undefined;
  const selectedArrow =
    selected?.kind === "arrow" ? room?.view.arrows.get(selected.id) : undefined;
  const arrow =
    selectedArrow && room
      ? selectVisibleArrows(room.view.arrows.values()).find(
          ({ fromId, toId }) =>
            fromId === selectedArrow.fromId && toId === selectedArrow.toId,
        )
      : undefined;
  const title = status?.hasLoadedSnapshot
    ? (room?.view.title ?? initialTitle)
    : initialTitle;

  const inviteUrl = new URL(`/r/${roomId}`, window.location.origin).href;
  async function copyInvite(trigger: HTMLButtonElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteTrigger(undefined);
      ui.setState({ toast: "邀请链接已复制，收到链接的人都能编辑" });
    } catch {
      clearToast();
      setInviteTrigger(trigger);
    }
  }

  function closeInvite() {
    setInviteTrigger(undefined);
    inviteTrigger?.focus({ preventScroll: true });
  }

  const canCancelNote =
    editing?.root === "elements" &&
    editing.fresh &&
    element &&
    editing.id === element.id &&
    !element.text.trim() &&
    !members.some((member) => member.selectedIds.includes(element.id)) &&
    !reactions.has(element.id);
  function cancelNote() {
    if (
      room &&
      canCancelNote &&
      element &&
      ui.getState().editing?.fresh &&
      deletable
    ) {
      room.undo.discardEmptyNote(element.id);
    }
    ui.setState({ editing: undefined });
  }

  function updateColor(color: ShapeColor): void {
    if (room && element && editable)
      changeObjectColor(room.doc, room.undo, "elements", element.id, color);
  }

  function updateFontSize(size: FontSize): void {
    if (room && element && editable)
      changeElementFontSize(room.doc, room.undo, element.id, size);
  }

  function updateZoneColor(color: ZoneColor): void {
    if (room && zone && editable)
      changeObjectColor(room.doc, room.undo, "zones", zone.id, color);
  }

  function updateArrow(
    change: { color: StrokeColor } | { style: ArrowStyle },
  ): void {
    if (room && arrow && editable)
      changeArrowAppearance(room.doc, room.undo, arrow.id, change);
  }

  function removeSelection(): void {
    if (!room || !selected || !deletable) return;
    deleteSelection(room.doc, room.undo, selected);
    ui.setState({ selected: undefined, arrowStart: undefined });
  }

  return (
    <div className="room-page">
      <div className="room-chrome">
        <TopBar
          title={title}
          identity={identity}
          members={members}
          onNickname={renameIdentity}
          status={status}
          undo={room?.undo}
          canEdit={editable}
          editing={editable && editing?.root === "meta"}
          onEdit={() =>
            ui.setState({
              editing: { root: "meta" },
              tool: "select",
              selected: undefined,
              arrowStart: undefined,
            })
          }
          onExit={() => ui.setState({ editing: undefined })}
          onLimit={() => ui.setState({ toast: "白板标题最多 100 个字符" })}
          onInvite={(button) => {
            void copyInvite(button);
          }}
        />
        {storageNotice && (
          <p className="room-storage-notice">{storageNotice}</p>
        )}
      </div>
      {room && status?.hasLoadedSnapshot ? (
        <CanvasStage
          doc={room.doc}
          view={room.view}
          undo={room.undo}
          ui={ui}
          identity={identity}
          presence={presence}
          members={members}
          objectLimit={objectLimit}
          canEdit={editable}
          canDelete={deletable}
          canSelectText={canSelectText}
          selectedArrowId={arrow?.id}
          onCancelNote={cancelNote}
          onDuplicate={duplicate}
          reactions={reactions}
          bursts={bursts}
          onReact={reactTo}
          onBurstEnd={finishBurst}
        />
      ) : (
        <main className="canvas-loading" aria-busy="true">
          正在连接白板…
        </main>
      )}
      <StatusBanner
        status={status}
        onRetry={() => clientRef.current?.retry()}
        onRecheckStorage={() => clientRef.current?.recheckStorage()}
        navigate={navigate}
      />
      {room && status?.hasLoadedSnapshot && (
        <BottomToolbar
          ui={ui}
          canEdit={editable}
          empty={
            room.view.elements.size === 0 &&
            room.view.zones.size === 0 &&
            room.view.strokes.size === 0 &&
            room.view.comments.size === 0
          }
          canUndo={editing ? room.undo.canUndoText : room.undo.undoCount > 0}
          canRedo={editing ? room.undo.canRedoText : room.undo.redoCount > 0}
          onUndo={() => (editing ? room.undo.undoText() : room.undo.undo())}
          onRedo={() => (editing ? room.undo.redoText() : room.undo.redo())}
        />
      )}
      {element &&
        (!editing ||
          (element.type === "sticky" &&
            editing.root === "elements" &&
            editing.id === element.id)) && (
          <QuickActionBar
            key={element.id}
            label={element.type === "sticky" ? "便签操作" : "图形操作"}
            swatches={
              element.type === "sticky" ? STICKY_SWATCHES : SHAPE_SWATCHES
            }
            color={element.color}
            font={{
              size: element.fontSize,
              onChange: updateFontSize,
              family:
                element.type === "sticky"
                  ? {
                      value: element.fontFamily ?? "sans",
                      change: (font) => {
                        if (room && editable)
                          changeNoteFont(room.doc, room.undo, element.id, font);
                      },
                    }
                  : undefined,
            }}
            onColor={updateColor}
            onDelete={removeSelection}
            onDuplicate={() => duplicate(new Set([element.id]))}
            canEdit={editable}
            canDelete={deletable}
          >
            {canCancelNote && deletable && (
              <button
                type="button"
                className="cancel-placement"
                onMouseDown={(event) => event.preventDefault()}
                onClick={cancelNote}
              >
                取消新建 <kbd>Esc</kbd>
              </button>
            )}
            <ReactionButtons
              votes={reactions.get(element.id)}
              clientId={identity.clientId}
              canEdit={editable}
              onReact={(emoji) => reactTo(element.id, emoji)}
            />
          </QuickActionBar>
        )}
      {zone && !editing && (
        <QuickActionBar
          key={zone.id}
          label="分区操作"
          swatches={ZONE_SWATCHES}
          color={zone.color}
          onColor={updateZoneColor}
          onDelete={removeSelection}
          canEdit={editable}
          canDelete={deletable}
        />
      )}
      {arrow && !editing && (
        <QuickActionBar
          key={arrow.id}
          label="连线操作"
          swatches={STROKE_SWATCHES}
          color={arrow.color}
          onColor={(color) => updateArrow({ color })}
          onDelete={removeSelection}
          canEdit={editable}
          canDelete={deletable}
        >
          {(["solid", "dashed"] as const).map((style) => (
            <button
              key={style}
              type="button"
              className="quiet-button arrow-style"
              disabled={!editable}
              aria-pressed={style === arrow.style}
              onClick={() => updateArrow({ style })}
            >
              {style === "solid" ? "实线" : "虚线"}
            </button>
          ))}
          <button
            className="quiet-button"
            type="button"
            disabled={!editable}
            onClick={() =>
              ui.setState({ editing: { root: "arrows", id: arrow.id } })
            }
          >
            编辑标签
          </button>
        </QuickActionBar>
      )}
      {inviteTrigger && (
        <aside
          className="invite-link"
          onMouseDown={(event) => {
            if (!(event.target instanceof HTMLInputElement))
              event.preventDefault();
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setInviteTrigger(undefined);
          }}
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              event.key.toLowerCase() === "d"
            )
              event.preventDefault();
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              closeInvite();
            }
          }}
        >
          <label htmlFor="invite-url">邀请链接</label>
          <input
            autoFocus
            id="invite-url"
            aria-describedby="invite-permission"
            readOnly
            value={inviteUrl}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button className="quiet-button" type="button" onClick={closeInvite}>
            关闭
          </button>
          <small id="invite-permission">
            <BoardIcon name="lock" size={14} />
            收到链接的人都能编辑
          </small>
        </aside>
      )}
      <Toast message={toast} clear={clearToast} />
    </div>
  );
}
