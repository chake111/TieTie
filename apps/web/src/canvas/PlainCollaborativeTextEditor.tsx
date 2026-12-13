import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { simpleDiffStringWithCursor } from "lib0/diff";
import * as Y from "yjs";
import { countCodePoints, truncateCodePoints } from "@tietie/shared";
import type { UndoController, TextTarget } from "../sync/undo-controller";

type ExitReason = "blur" | "done" | "target-removed";

interface EditorProps {
  controller: UndoController;
  target: TextTarget;
  maxCodePoints: number;
  ariaLabel: string;
  className?: string;
  multiline?: boolean;
  onExit?: (reason: ExitReason) => void;
  onLimit?: () => void;
}

interface TextSelection {
  start: number;
  end: number;
  backwards: boolean;
}

interface RelativeSelection {
  start: Y.RelativePosition;
  end: Y.RelativePosition;
  backwards: boolean;
}

interface Composition {
  baseline: string;
  selection: TextSelection;
  anchors: RelativeSelection;
  result?: string;
}

function caret(offset: number): TextSelection {
  return { start: offset, end: offset, backwards: false };
}

function readSelection(
  element: HTMLElement,
  target?: StaticRange,
): TextSelection | undefined {
  const document = element.ownerDocument;
  const selection = document.getSelection();
  const anchorNode = target?.startContainer ?? selection?.anchorNode;
  const focusNode = target?.endContainer ?? selection?.focusNode;
  if (
    !anchorNode ||
    !focusNode ||
    !element.contains(anchorNode) ||
    !element.contains(focusNode)
  )
    return undefined;

  const range = document.createRange();
  range.selectNodeContents(element);
  range.setEnd(anchorNode, target?.startOffset ?? selection!.anchorOffset);
  const anchor = range.toString().length;
  range.selectNodeContents(element);
  range.setEnd(focusNode, target?.endOffset ?? selection!.focusOffset);
  const focus = range.toString().length;
  return {
    start: Math.min(anchor, focus),
    end: Math.max(anchor, focus),
    backwards: anchor > focus,
  };
}

function writeDom(
  element: HTMLElement,
  text: string,
  selection?: TextSelection,
): void {
  // Chromium places the next insertion before a trailing newline unless the
  // last empty line has a line box. A br leaves textContent offsets intact.
  if (
    element.textContent !== text ||
    element.childElementCount > 0 ||
    element.childNodes.length > 1 ||
    text.endsWith("\n")
  ) {
    element.textContent = text;
    if (text.endsWith("\n"))
      element.append(element.ownerDocument.createElement("br"));
  }
  if (!selection || element.ownerDocument.activeElement !== element) return;

  const node = element.firstChild ?? element;
  const start = Math.min(text.length, selection.start);
  const end = Math.min(text.length, selection.end);
  element.ownerDocument
    .getSelection()
    ?.setBaseAndExtent(
      node,
      selection.backwards ? end : start,
      node,
      selection.backwards ? start : end,
    );
}

function anchorSelection(
  text: Y.Text,
  selection: TextSelection,
): RelativeSelection {
  const start = Math.min(text.length, selection.start);
  const end = Math.min(text.length, selection.end);
  const first = Y.createRelativePositionFromTypeIndex(
    text,
    start,
    start === end ? -1 : 0,
  );
  return {
    start: first,
    end:
      start === end
        ? first
        : Y.createRelativePositionFromTypeIndex(text, end, -1),
    backwards: selection.backwards,
  };
}

function resolveSelection(
  text: Y.Text,
  selection: RelativeSelection | undefined,
): TextSelection | undefined {
  if (!text.doc || !selection) return undefined;
  const start = Y.createAbsolutePositionFromRelativePosition(
    selection.start,
    text.doc,
  );
  const end = Y.createAbsolutePositionFromRelativePosition(
    selection.end,
    text.doc,
  );
  if (start?.type !== text || end?.type !== text) return undefined;
  return {
    start: start.index,
    end: Math.max(start.index, end.index),
    backwards: selection.backwards,
  };
}

function changedRange(
  previous: string,
  current: string,
  target: TextSelection | undefined,
  caretAfter: number,
) {
  if (target) {
    const { start, end } = target;
    const insertedEnd = current.length - (previous.length - end);
    if (
      insertedEnd >= start &&
      current.startsWith(previous.slice(0, start)) &&
      current.endsWith(previous.slice(end))
    ) {
      return {
        index: start,
        remove: end - start,
        insert: current.slice(start, insertedEnd),
      };
    }
  }
  // Some browsers omit the affected range for a native deletion.
  const cursor = Math.max(
    0,
    caretAfter - Math.max(0, current.length - previous.length),
  );
  return simpleDiffStringWithCursor(previous, current, cursor);
}

export function PlainCollaborativeTextEditor({
  controller,
  target,
  maxCodePoints,
  ariaLabel,
  className,
  multiline = true,
  onExit,
  onLimit,
}: EditorProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const root = target.root;
  const id = root === "meta" ? undefined : target.id;
  const reportExit = useEffectEvent((reason: ExitReason) => onExit?.(reason));
  const reportLimit = useEffectEvent(() => onLimit?.());

  useLayoutEffect(() => {
    const node = elementRef.current;
    if (!node) return;
    const element = node;
    const editTarget: TextTarget =
      root === "meta" ? { root } : { root, id: id ?? "" };
    const active = controller.enterTextEdit(editTarget, () =>
      finish("target-removed"),
    );
    if (!active) {
      element.setAttribute("contenteditable", "false");
      reportExit("target-removed");
      return;
    }
    const session = active;
    const { text } = session;
    const doc = text.doc;
    if (!doc) {
      session.finish();
      return;
    }
    let composition: Composition | undefined;
    let inputTarget: TextSelection | undefined;
    let pendingSelection: RelativeSelection | undefined;
    let timer: number | undefined;
    let blurred = false;
    let writing = false;
    let finished = false;

    function clearTimer(): void {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    }

    function finish(reason: ExitReason): void {
      if (finished) return;
      finished = true;
      clearTimer();
      composition = undefined;
      session.finish();
      element.setAttribute("contenteditable", "false");
      reportExit(reason);
    }

    function normalizeLines(value: string): string {
      const text = value.replace(/\r\n?/g, "\n");
      return multiline ? text : text.replaceAll("\n", " ");
    }

    function replace(
      start: number,
      end: number,
      inserted: string,
      selection?: TextSelection,
    ): void {
      const previous = text.toString();
      const selectedText = previous.slice(start, end);
      const outside =
        countCodePoints(previous.slice(0, start)) +
        countCodePoints(previous.slice(end));
      const clipped = truncateCodePoints(
        inserted,
        Math.max(countCodePoints(selectedText), maxCodePoints - outside),
      );
      const wasClipped = clipped !== inserted;
      if (selectedText !== clipped) {
        writing = true;
        try {
          session.change((value) => {
            if (end > start) value.delete(start, end - start);
            if (clipped) value.insert(start, clipped);
          });
        } finally {
          writing = false;
        }
      }
      if (finished) return;
      const next =
        selection && !wasClipped
          ? selection
          : resolveSelection(
              text,
              anchorSelection(text, caret(start + clipped.length)),
            );
      writeDom(element, text.toString(), next);
      if (wasClipped) reportLimit();
    }

    function replaceSelection(input: string): void {
      const { start, end } = readSelection(element) ?? caret(text.length);
      replace(start, end, normalizeLines(input));
    }

    function settleComposition(): void {
      const current = composition;
      if (!current || current.result === undefined || finished) return;
      clearTimer();
      composition = undefined;
      const value = element.textContent ?? "";
      const mapped = resolveSelection(text, current.anchors);
      if (value === current.baseline || current.result === "" || !mapped) {
        writeDom(element, text.toString(), mapped);
        return;
      }
      const prefix = current.baseline.slice(0, current.selection.start);
      const suffix = current.baseline.slice(current.selection.end);
      const inserted =
        value.length >= prefix.length + suffix.length &&
        value.startsWith(prefix) &&
        value.endsWith(suffix)
          ? value.slice(prefix.length, value.length - suffix.length)
          : current.result;
      replace(mapped.start, mapped.end, normalizeLines(inserted));
    }

    function scheduleSettlement(): void {
      clearTimer();
      // Final input can arrive after compositionend before this fallback runs.
      timer = window.setTimeout(() => {
        timer = undefined;
        settleComposition();
        if (blurred) finish("blur");
      }, 0);
    }

    function onCompositionStart(): void {
      if (finished || composition) return;
      const selection = readSelection(element) ?? caret(text.length);
      composition = {
        baseline: element.textContent ?? "",
        selection,
        anchors: anchorSelection(text, selection),
      };
    }

    function onCompositionEnd(event: CompositionEvent): void {
      if (!composition || finished) return;
      composition.result = event.data;
      scheduleSettlement();
    }

    function onInput(event: Event): void {
      if (finished) return;
      const isComposing = event instanceof InputEvent && event.isComposing;
      if (composition) {
        if (!isComposing && composition.result !== undefined) {
          settleComposition();
          if (blurred) finish("blur");
        }
        return;
      }
      if (isComposing) return;
      const current = normalizeLines(element.textContent ?? "");
      const selection = readSelection(element);
      const { index, remove, insert } = changedRange(
        text.toString(),
        current,
        inputTarget,
        selection?.start ?? current.length,
      );
      inputTarget = undefined;
      replace(index, index + remove, insert, selection);
    }

    function onPaste(event: ClipboardEvent): void {
      event.preventDefault();
      if (!finished && !composition) {
        const plain = event.clipboardData?.getData("text/plain");
        if (plain) replaceSelection(plain);
      }
    }

    function onBeforeInput(event: InputEvent): void {
      const type = event.inputType;
      inputTarget = undefined;
      if (type === "historyUndo" || type === "historyRedo") {
        event.preventDefault();
        if (!composition) {
          if (type === "historyUndo") session.undo();
          else session.redo();
        }
      } else if (
        type.startsWith("format") ||
        type.startsWith("insertFromPaste") ||
        type === "insertFromDrop" ||
        type === "insertOrderedList" ||
        type === "insertUnorderedList" ||
        type === "insertHorizontalRule" ||
        type === "insertLink"
      ) {
        event.preventDefault();
      } else if (
        !composition &&
        !event.isComposing &&
        (type === "insertParagraph" || type === "insertLineBreak")
      ) {
        event.preventDefault();
        if (multiline) replaceSelection("\n");
        else finish("done");
      } else if (!composition && !event.isComposing) {
        inputTarget = readSelection(element, event.getTargetRanges?.()[0]);
      }
    }

    function onKeyDown(event: KeyboardEvent): void {
      event.stopPropagation();
      if (finished || composition || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        (key === "z" || key === "y")
      ) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) session.redo();
        else session.undo();
        return;
      }
      if (key === "escape" || (!multiline && key === "enter")) {
        event.preventDefault();
        finish("done");
      }
    }

    function onBlur(): void {
      if (finished) return;
      if (composition) {
        blurred = true;
        scheduleSettlement();
      } else {
        finish("blur");
      }
    }

    function beforeTransaction(): void {
      pendingSelection = undefined;
      if (writing || composition || finished) return;
      const selection = readSelection(element);
      if (selection) pendingSelection = anchorSelection(text, selection);
    }

    function renderSharedText(
      event: Y.YTextEvent,
      transaction: Y.Transaction,
    ): void {
      if (writing || composition || finished) return;
      let next = resolveSelection(text, pendingSelection);
      // A local history step restores its edited range. Remote changes keep
      // relative anchors so a peer's typing cannot steal the insertion point.
      if (transaction.local && transaction.origin instanceof Y.UndoManager) {
        let offset = 0;
        for (const change of event.delta) {
          offset += change.retain ?? 0;
          if (typeof change.insert === "string") offset += change.insert.length;
          if (change.delete || change.insert) next = caret(offset);
        }
      }
      writeDom(element, text.toString(), next);
      pendingSelection = undefined;
    }

    const listeners = new AbortController();
    const events = { signal: listeners.signal };
    element.addEventListener("compositionstart", onCompositionStart, events);
    element.addEventListener("compositionend", onCompositionEnd, events);
    element.addEventListener("input", onInput, events);
    element.addEventListener("paste", onPaste, events);
    element.addEventListener("beforeinput", onBeforeInput, events);
    element.addEventListener("keydown", onKeyDown, events);
    element.addEventListener("blur", onBlur, events);
    doc.on("beforeTransaction", beforeTransaction);
    text.observe(renderSharedText);
    element.setAttribute("contenteditable", "plaintext-only");
    element.focus({ preventScroll: true });
    writeDom(
      element,
      text.toString(),
      root === "meta"
        ? { ...caret(text.length), start: 0 }
        : caret(text.length),
    );

    return () => {
      listeners.abort();
      doc.off("beforeTransaction", beforeTransaction);
      text.unobserve(renderSharedText);
      settleComposition();
      clearTimer();
      session.finish();
    };
  }, [controller, root, id, maxCodePoints, multiline]);

  return (
    <div
      ref={elementRef}
      role="textbox"
      aria-label={ariaLabel}
      aria-multiline={multiline}
      className={className}
      tabIndex={0}
      contentEditable="plaintext-only"
    />
  );
}
