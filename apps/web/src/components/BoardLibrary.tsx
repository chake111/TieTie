import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { sanitizeTitle, TEXT_LIMITS } from "@tietie/shared";
import { renameBoard } from "../sync/rename-board";
import { BoardIcon } from "./BoardIcon";
import {
  updateRecentTitle,
  forgetRoom,
  organizeRoom,
  stages,
  type RecentRoom,
  type Progress,
} from "../store/identity-store";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});

const covers = ["flower", "coffee", "book", "leaf", "heart", "star"] as const;

function roomCovers(rooms: readonly { roomId: string; title: string }[]) {
  const byTitle = new Map<string, Set<string>>();
  const result = new Map<string, string>();
  const assigned = new Set<string>();
  // Reopening a board changes its position. Assign stickers independently of visit order.
  for (const { title, roomId } of [...rooms].sort((a, b) =>
    a.roomId.localeCompare(b.roomId),
  )) {
    const used = byTitle.get(title) ?? new Set<string>();
    if (used.size === covers.length) used.clear();
    const available = covers.filter((cover) => !used.has(cover));
    const fresh = available.filter((cover) => !assigned.has(cover));
    const choices = fresh.length ? fresh : available;
    const index = Array.from(roomId).reduce(
      (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
      0,
    );
    const mark = choices.at(index % choices.length)!;
    assigned.add(mark);
    used.add(mark);
    byTitle.set(title, used);
    result.set(roomId, mark);
  }
  return result;
}

const dayFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "long",
  day: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("zh-CN", { timeStyle: "short" });

function visitLabel(value: number, today: Date) {
  const day = new Date(value);
  if (day.toDateString() === today.toDateString())
    return "今天 " + timeFormat.format(day);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString())
    return "昨天 " + timeFormat.format(day);
  return day.getFullYear() === today.getFullYear()
    ? dayFormat.format(day)
    : day.toLocaleDateString("zh-CN");
}

type Mode = "recent" | "purpose" | "progress";
const modes = [
  { id: "recent", name: "最近访问", icon: "clock" },
  { id: "purpose", name: "按用途", icon: "folder" },
  { id: "progress", name: "按进度", icon: "columns" },
] as const;

function Cover({ room, mark }: { room: RecentRoom; mark: string }) {
  return (
    <span className="board-cover" aria-hidden="true">
      {room.cover?.length ? (
        <svg className="mini-board" viewBox="0 0 200 100">
          {room.cover.map(({ x, y, w, h, color }, i) => (
            <rect
              key={i}
              className={`tone-card-${color}`}
              x={x}
              y={y}
              width={w}
              height={h}
              rx={Math.min(2, w / 10)}
            />
          ))}
        </svg>
      ) : null}
      <svg
        className={room.cover?.length ? "cover-badge" : "cover-sticker"}
        viewBox="0 0 72 72"
      >
        <use href={`/assets/folder-stickers.svg#${mark}`} />
      </svg>
    </span>
  );
}

function Organize({
  room,
  groups,
  onClose,
}: {
  room: RecentRoom;
  groups: string[];
  onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [title, setTitle] = useState(room.title);
  const [original, setOriginal] = useState(room.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [initial] = useState({ group: room.group, progress: room.progress });
  const [group, setGroup] = useState(room.group ?? "");
  const [progress, setProgress] = useState(room.progress);
  const [removing, setRemoving] = useState(false);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => {
      request.current?.abort();
      dialog.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (!removing) {
      nameInput.current?.focus({ preventScroll: true });
      nameInput.current?.select();
    }
  }, [removing]);
  function close() {
    const dialog = modal.current;
    if (!dialog?.open) return;
    request.current?.abort();
    request.current = null;
    dialog.close();
    void Promise.allSettled(
      dialog.getAnimations().map((animation) => animation.finished),
    ).then(onClose);
  }
  const name = sanitizeTitle(title);
  const disabled =
    !name ||
    Array.from(title.trim()).length > TEXT_LIMITS.title ||
    (!group.trim() && !!group.length);
  async function submit() {
    if (request.current) return;
    if (removing) {
      close();
      forgetRoom(room.roomId);
      return;
    }
    if (disabled) return;
    if (name !== original) {
      const controller = new AbortController();
      request.current = controller;
      setSaving(true);
      setError("");
      try {
        const actual = await renameBoard(
          room.roomId,
          original,
          name,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        updateRecentTitle(room.roomId, actual);
        if (actual !== name) {
          setOriginal(actual);
          setError("白板已改名为「" + actual + "」。请确认是否覆盖。");
          return;
        }
      } catch {
        if (!controller.signal.aborted)
          setError("暂时无法确认改名，请检查连接后重试。");
        return;
      } finally {
        request.current = null;
        setSaving(false);
      }
    }
    const purpose = group.trim() || undefined;
    if (purpose !== initial.group || progress !== initial.progress)
      organizeRoom(room.roomId, {
        ...(purpose !== initial.group ? { group: purpose } : {}),
        ...(progress !== initial.progress ? { progress } : {}),
      });
    close();
  }
  return (
    <dialog
      ref={modal}
      className="room-organize"
      aria-labelledby="organize-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <header>
          <h2 id="organize-title">{removing ? "移除访问记录" : "整理白板"}</h2>
          <button
            className="action-icon"
            type="button"
            onClick={close}
            aria-label="关闭"
          >
            <BoardIcon name="close" />
          </button>
        </header>
        {removing && <strong className="organize-title">{room.title}</strong>}
        {removing ? (
          <p>
            将在此浏览器移除记录、分组和封面。白板内容保留，之后可凭链接打开。
          </p>
        ) : (
          <>
            <label htmlFor="board-name">白板名称</label>
            <input
              id="board-name"
              ref={nameInput}
              value={title}
              disabled={saving}
              autoComplete="off"
              onChange={(event) => setTitle(event.target.value)}
              aria-describedby="name-hint"
            />
            <small id="name-hint">
              {Array.from(title.trim()).length > TEXT_LIMITS.title
                ? "名称最多 " + TEXT_LIMITS.title + " 个字"
                : "名称对协作者可见。用途和进度保存在此浏览器。"}
            </small>
            {error && <p role="alert">{error}</p>}
            <label htmlFor="purpose">用途</label>
            <input
              id="purpose"
              disabled={saving}
              list="saved-groups"
              maxLength={24}
              placeholder="输入或选择分组，如工作、个人"
              autoComplete="off"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
            />
            <datalist id="saved-groups">
              {groups.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <span className="stage-label">进度</span>
            <div className="organize-stages" role="group" aria-label="进度">
              {stages.map((name) => (
                <button
                  type="button"
                  key={name}
                  disabled={saving}
                  aria-pressed={progress === name}
                  onClick={() =>
                    setProgress(progress === name ? undefined : name)
                  }
                >
                  {name}
                </button>
              ))}
            </div>
          </>
        )}
        <footer>
          {removing ? (
            <button
              type="button"
              className="quiet-button"
              onClick={() => setRemoving(false)}
            >
              取消
            </button>
          ) : (
            <button
              type="button"
              className="forget"
              disabled={saving}
              aria-label="从最近访问列表移除"
              onClick={() => {
                setRemoving(true);
              }}
            >
              <BoardIcon name="trash" size={15} />
              移除记录
            </button>
          )}
          <button
            type="submit"
            className={
              removing ? "primary-button remove-record" : "primary-button"
            }
            disabled={saving || (!removing && disabled)}
          >
            {removing ? "确认移除" : saving ? "正在保存…" : "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function BoardLibrary({
  recent,
  matches,
  query,
}: {
  recent: RecentRoom[];
  matches?: RecentRoom[];
  query: string;
}) {
  const [mode, setMode] = useState<Mode>("recent");
  const [editing, setEditing] = useState<string>();
  const [dragging, setDragging] = useState<string>();
  const [target, setTarget] = useState<string>();
  const marks = useMemo(() => roomCovers(recent), [recent]);
  const groups = [
    ...new Set(recent.flatMap((room) => (room.group ? [room.group] : []))),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const current = recent.find((room) => room.roomId === editing);
  const today = new Date();
  const organized = mode !== "recent" && !matches;

  const grid = useRef<HTMLUListElement>(null);
  const [paging, setPaging] = useState({ query, page: 0 });
  const page = paging.query === query ? paging.page : 0;
  function setPage(page: number) {
    setPaging({ query, page });
  }
  const returnTo = useRef<string | undefined>(undefined);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  useLayoutEffect(() => {
    if (editing || !returnTo.current) return;
    const trigger =
      buttons.current.get(returnTo.current) ??
      buttons.current.values().next().value ??
      document.getElementById("join-room");
    returnTo.current = undefined;
    trigger?.focus({ preventScroll: true });
    (trigger?.closest(".board-tile") ?? trigger)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [editing, dragging]);
  const [capacity, setCapacity] = useState(1);
  const rooms = matches ?? recent;
  const pages = Math.ceil(rooms.length / capacity);
  const currentPage = Math.min(page, Math.max(0, pages - 1));

  useLayoutEffect(() => {
    const list = grid.current;
    const tile = list?.firstElementChild;
    if (!list || !tile) return;
    function measure() {
      if (!list || !tile) return;
      const style = getComputedStyle(list);
      const columns = style.gridTemplateColumns.split(" ").length;
      const gap = parseFloat(style.rowGap);
      const height = tile.getBoundingClientRect().height;
      const rows = Math.floor((list.clientHeight - 10 + gap) / (height + gap));
      setCapacity(columns * Math.max(1, rows));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(tile);
    return () => observer.disconnect();
  }, [organized, currentPage, rooms]);
  function card(room: RecentRoom) {
    const mark = marks.get(room.roomId) ?? "flower";
    return (
      <li
        key={room.roomId}
        className={`board-tile mark-${mark}`}
        draggable={organized}
        onDragStart={(e) => {
          if (!organized) {
            e.preventDefault();
            return;
          }
          e.dataTransfer.setData("text/plain", "TieTie");
          e.dataTransfer.effectAllowed = "move";
          setDragging(room.roomId);
        }}
        onDragEnd={() => {
          setDragging(undefined);
          setTarget(undefined);
        }}
      >
        <a href={`/r/${room.roomId}`} draggable={false}>
          <Cover room={room} mark={mark} />
          <strong data-tip={room.title}>{room.title}</strong>
          <span className="tile-info">
            <time
              data-tip={dateFormat.format(room.visitedAt)}
              dateTime={new Date(room.visitedAt).toISOString()}
            >
              {visitLabel(room.visitedAt, today)}
            </time>
            {room.group && (!organized || mode !== "purpose") && (
              <span className="tile-purpose">{room.group}</span>
            )}
            {room.progress && (!organized || mode !== "progress") && (
              <span className="tile-progress">{room.progress}</span>
            )}
          </span>
        </a>
        <button
          type="button"
          aria-label={`整理白板 ${room.title}`}
          className="tile-options action-icon"
          ref={(button) => {
            if (button) buttons.current.set(room.roomId, button);
            else buttons.current.delete(room.roomId);
          }}
          data-tip="重命名、分组或移除"
          onClick={() => {
            returnTo.current = room.roomId;
            setEditing(room.roomId);
          }}
        >
          <BoardIcon name="more" size={20} />
        </button>
      </li>
    );
  }
  function column(name: string | undefined) {
    const boards = recent.filter(
      (room) => (mode === "purpose" ? room.group : room.progress) === name,
    );
    const label = name ?? (mode === "purpose" ? "未分组" : "未设置");
    return (
      <section
        key={name === undefined ? "empty" : "group-" + name}
        className={target === label ? "board-column drop-here" : "board-column"}
        onDragOver={(e) => {
          if (!dragging) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setTarget(label);
        }}
        onDragLeave={(e) => {
          if (
            !(e.relatedTarget instanceof Node) ||
            !e.currentTarget.contains(e.relatedTarget)
          )
            setTarget(undefined);
        }}
        onDrop={(e) => {
          if (!dragging) return;
          e.preventDefault();
          returnTo.current = dragging;
          organizeRoom(
            dragging,
            mode === "purpose"
              ? { group: name }
              : { progress: name as Progress | undefined },
          );
          setDragging(undefined);
          setTarget(undefined);
        }}
      >
        <h3 data-tip={label}>
          {label} <small>{boards.length}</small>
        </h3>
        <ul>{boards.map(card)}</ul>
        {!boards.length && <span className="drop-label">拖到这里</span>}
      </section>
    );
  }
  return (
    <section className="library" aria-labelledby="library-heading">
      <div className="library-header">
        <h2 id="library-heading">{matches ? "匹配的白板" : "我的白板"}</h2>
        {!organized && pages > 1 && (
          <nav className="library-pages" aria-label="白板翻页">
            <button
              className="action-icon"
              aria-label="上一页"
              type="button"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              <BoardIcon name="previous" size={17} />
            </button>
            <span aria-live="polite">
              {currentPage + 1} / {pages}
            </span>
            <button
              className="action-icon"
              aria-label="下一页"
              type="button"
              disabled={currentPage === pages - 1}
              onClick={() => setPage(currentPage + 1)}
            >
              <BoardIcon name="next" size={17} />
            </button>
          </nav>
        )}
        {matches ? (
          <span role="status">
            {matches.length > 1
              ? `找到 ${matches.length} 张，请选择要打开的白板`
              : matches.length
                ? "1 个结果"
                : "未找到匹配的白板"}
          </span>
        ) : (
          <div className="library-modes" role="group" aria-label="查看方式">
            {modes.map(({ id, name, icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
              >
                <BoardIcon name={icon} size={16} />
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
      {organized ? (
        <>
          <p className="library-tip">
            {mode === "purpose" && !groups.length
              ? "点白板标题右侧的「···」添加用途。"
              : "拖动白板切换分组，或点「···」整理。"}
          </p>
          <div className="board-columns" key={mode}>
            <div className="board-strip">
              {column(undefined)}
              {(mode === "purpose" ? groups : stages).map(column)}
            </div>
          </div>
        </>
      ) : (
        <ul ref={grid} className="recent-grid">
          {rooms
            .slice(currentPage * capacity, (currentPage + 1) * capacity)
            .map(card)}
        </ul>
      )}
      {current && (
        <Organize
          key={current.roomId}
          room={current}
          groups={groups}
          onClose={() =>
            setEditing((id) => (id === current.roomId ? undefined : id))
          }
        />
      )}
    </section>
  );
}
