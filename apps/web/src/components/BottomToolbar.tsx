import { Fragment, type MouseEvent } from "react";
import { useStore } from "zustand";
import { chooseTool, type RoomUiStore, type Tool } from "../store/ui-store";
import { modifierKey, toolShortcuts } from "./shortcut-keys";
import { BrandMark } from "./Brand";
import { BoardIcon } from "./BoardIcon";
import {
  FontPicker,
  STICKY_SWATCHES,
  STROKE_SWATCHES,
  Swatches,
} from "./QuickActionBar";

const shapeShortcuts = toolShortcuts.filter(
  ([id]) => id === "rect" || id === "circle",
);
const shapeKeys = shapeShortcuts.map(([, , key]) => key).join(" ");
const tools = toolShortcuts
  .filter(([id]) => id !== "circle")
  .map(([id, label, key]) =>
    id === "rect"
      ? { id: "shape" as const, label: "基础图形", key: shapeKeys }
      : { id, label, key },
  );

export function BottomToolbar({
  ui,
  canEdit,
  empty,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  ui: RoomUiStore;
  canEdit: boolean;
  empty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}) {
  const current = useStore(ui, (state) => state.tool);
  const drafting = useStore(
    ui,
    (state) => !!state.commentDraft || !!state.editing,
  );
  const penColor = useStore(ui, (state) => state.penColor);
  const stickyColor = useStore(ui, (state) => state.stickyColor);
  const stickyTypeface = useStore(ui, (state) => state.stickyTypeface);
  const stickyFont = useStore(ui, (state) => state.stickyFont);
  function choose(event: MouseEvent<HTMLButtonElement>, tool: Tool) {
    chooseTool(ui, tool === "note" && current === "note" ? "select" : tool);
    // Mouse users resume canvas gestures. Keyboard users keep native button focus.
    if (event.detail > 0) event.currentTarget.blur();
  }
  const active = current === "circle" || current === "rect" ? "shape" : current;
  const welcoming = empty && canEdit && !drafting && active === "select";
  return (
    <>
      {welcoming && (
        <section className="canvas-welcome" aria-label="开始使用白板">
          <div className="welcome-mark">
            <BrandMark />
            <span className="wordmark">TieTie</span>
          </div>
          <div className="welcome-actions">
            <button type="button" onClick={(event) => choose(event, "note")}>
              <BoardIcon name="note" size={19} />
              贴一张便签 <kbd>N</kbd>
            </button>
          </div>
        </section>
      )}
      {active === "note" && (
        <div
          className="property-panel new-note"
          role="toolbar"
          aria-label="便签颜色"
        >
          <strong className="panel-name">新建便签</strong>
          <span className="panel-label">颜色</span>
          <Swatches
            swatches={STICKY_SWATCHES}
            color={stickyColor}
            canEdit={canEdit}
            onColor={(stickyColor) => ui.setState({ stickyColor })}
          />
          <span className="font-caption">字号</span>
          <FontPicker
            canEdit={canEdit}
            font={{
              size: stickyFont,
              family: {
                value: stickyTypeface,
                change: (stickyTypeface) => ui.setState({ stickyTypeface }),
              },
              onChange: (stickyFont) => ui.setState({ stickyFont }),
            }}
          />
          <span className="place-tip">点击画布放置便签</span>
          <button
            className="cancel-placement"
            type="button"
            onClick={(event) => choose(event, "select")}
          >
            取消放置 <kbd>Esc</kbd>
          </button>
        </div>
      )}
      <div
        className="bottom-toolbar"
        onPointerDownCapture={(event) => {
          // Even a disabled history button can blur the editor before click.
          if (
            event.target instanceof Element &&
            event.target.closest(".history-action")
          )
            event.preventDefault();
        }}
        role="toolbar"
        aria-label="白板工具"
      >
        {tools.map(({ id, label, key }) => (
          <Fragment key={id}>
            {id === "note" && (
              <span className="tool-divider" aria-hidden="true" />
            )}
            <div className="tool-slot">
              <button
                type="button"
                aria-label={label}
                aria-pressed={id === active}
                aria-keyshortcuts={key}
                data-tip={`${label} (${key.replace(" ", " / ")})`}
                disabled={!canEdit && id !== "select" && id !== "hand"}
                onClick={(event) => choose(event, id === "shape" ? "rect" : id)}
              >
                <BoardIcon name={id} />
                <span aria-hidden="true" className="tool-key">
                  {id === "shape"
                    ? (shapeShortcuts.find(([id]) => id === current)?.[2] ??
                      key[0])
                    : key}
                </span>
              </button>
              {id === "note" && welcoming && (
                <span className="first-note-hint">
                  选便签，再点画布
                  <svg
                    aria-hidden="true"
                    width="46"
                    height="33"
                    viewBox="0 0 46 33"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M43 3Q13 5 7 29m-4-11 4 11 10-7" />
                  </svg>
                </span>
              )}
              {active === id && id === "zone" && (
                <span className="tool-palette zone-hint">
                  拖动画框，单击使用默认大小
                </span>
              )}
              {active === id && id === "pen" && (
                <div
                  className="tool-palette"
                  role="toolbar"
                  aria-label="画笔颜色"
                >
                  <Swatches
                    swatches={STROKE_SWATCHES}
                    color={penColor}
                    canEdit={canEdit}
                    onColor={(penColor) => ui.setState({ penColor })}
                  />
                </div>
              )}
              {active === id && id === "shape" && (
                <div
                  className="tool-palette"
                  role="toolbar"
                  aria-label="图形类型"
                >
                  {(["rect", "circle"] as const).map((shape) => (
                    <button
                      key={shape}
                      type="button"
                      aria-pressed={current === shape}
                      disabled={!canEdit}
                      onClick={(event) => choose(event, shape)}
                    >
                      <BoardIcon name={shape} size={15} />
                      {shape === "rect" ? "矩形" : "圆形"}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Fragment>
        ))}
        <span className="tool-divider" aria-hidden="true" />
        <button
          type="button"
          aria-label="撤销"
          data-tip={`撤销 (${modifierKey}+Z)`}
          disabled={!canEdit || !canUndo}
          className="history-action"
          onClick={onUndo}
        >
          <BoardIcon name="undo" size={17} />
        </button>
        <button
          type="button"
          aria-label="重做"
          data-tip={`重做 (${modifierKey}+Y)`}
          disabled={!canEdit || !canRedo}
          className="history-action"
          onClick={onRedo}
        >
          <BoardIcon name="redo" size={17} />
        </button>
      </div>
    </>
  );
}
