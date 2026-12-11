import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getRoomRoots, initRoomDoc } from "@tietie/shared";
import { UndoController } from "../sync/undo-controller";
import { PlainCollaborativeTextEditor } from "./PlainCollaborativeTextEditor";

const target = { root: "elements", id: "note" } as const;
const disposables: (() => void)[] = [];

function room(initial: string) {
  const doc = initRoomDoc();
  getRoomRoots(doc).elements.set(
    "note",
    new Y.Map<unknown>([
      ["type", "sticky"],
      ["color", "yellow"],
      ["text", new Y.Text(initial)],
    ]),
  );
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const controller = new UndoController(doc);
  disposables.push(() => {
    controller.destroy();
    peer.destroy();
    doc.destroy();
  });
  return {
    doc,
    controller,
    text: () => textAt(doc),
    remoteEdit(change: (text: Y.Text) => void) {
      const basis = Y.encodeStateVector(doc);
      change(textAt(peer));
      const update = Y.encodeStateAsUpdate(peer, basis);
      act(() => Y.applyUpdate(doc, update));
    },
    remoteDelete() {
      const basis = Y.encodeStateVector(doc);
      getRoomRoots(peer).elements.delete("note");
      act(() => Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, basis)));
    },
  };
}

function textAt(doc: Y.Doc): Y.Text {
  const text = getRoomRoots(doc).elements.get("note")?.get("text");
  if (!(text instanceof Y.Text)) throw new Error("Expected collaborative text");
  return text;
}

function openEditor(controller: UndoController, limit = 100) {
  const onExit = vi.fn();
  const onLimit = vi.fn();
  render(
    <PlainCollaborativeTextEditor
      controller={controller}
      target={target}
      ariaLabel="协作文本"
      maxCodePoints={limit}
      onExit={onExit}
      onLimit={onLimit}
    />,
  );
  return {
    editor: screen.getByRole("textbox", { name: "协作文本" }),
    onExit,
    onLimit,
  };
}

function select(editor: HTMLElement, start: number, end = start) {
  editor.focus();
  const leaf = editor.firstChild ?? editor;
  document.getSelection()?.setBaseAndExtent(leaf, start, leaf, end);
}

function finishComposition(editor: HTMLElement, data: string) {
  fireEvent.compositionEnd(editor, { data });
  act(() => vi.runOnlyPendingTimers());
}

afterEach(() => {
  cleanup();
  for (const dispose of disposables.splice(0)) dispose();
  vi.useRealTimers();
});

it.each([
  ["before", (text: Y.Text) => text.insert(0, "R"), "RZb", 2],
  ["after", (text: Y.Text) => text.insert(1, "Q"), "ZQb", 1],
  ["deleted", (text: Y.Text) => text.delete(0, 1), "Zb", 1],
] as const)(
  "retains the composition span when the remote edit is %s",
  (_label, remoteChange, expected, caret) => {
    vi.useFakeTimers();
    const { controller, text, remoteEdit } = room("ab");
    const { editor } = openEditor(controller);
    select(editor, 0, 1);
    fireEvent.compositionStart(editor);
    editor.textContent = "Zb";
    fireEvent.input(editor, {
      inputType: "insertCompositionText",
      isComposing: true,
    });
    expect(text().toString()).toBe("ab");

    remoteEdit(remoteChange);
    expect(editor.textContent).toBe("Zb");
    finishComposition(editor, "Z");

    expect(text().toString()).toBe(expected);
    expect(editor.textContent).toBe(expected);
    expect(document.getSelection()?.anchorOffset).toBe(caret);
    fireEvent.blur(editor);
    expect(controller.undoCount).toBe(1);
  },
);

it("accepts the final input arriving after compositionend", () => {
  vi.useFakeTimers();
  const { controller, text } = room("ab");
  const { editor } = openEditor(controller);
  select(editor, 0, 1);
  fireEvent.compositionStart(editor);
  fireEvent.compositionEnd(editor, { data: "语" });
  expect(text().toString()).toBe("ab");
  editor.textContent = "语b";
  fireEvent.input(editor, {
    data: "语",
    inputType: "insertText",
    isComposing: false,
  });
  act(() => vi.runOnlyPendingTimers());
  expect(text().toString()).toBe("语b");
});

it("keeps remote text when a composition is cancelled and leaves history intact", () => {
  vi.useFakeTimers();
  const { controller, remoteEdit, text, doc } = room("ab");
  controller.performCanvasAction(() =>
    getRoomRoots(doc).elements.get("note")?.set("color", "pink"),
  );
  const { editor } = openEditor(controller);
  select(editor, 0, 2);
  fireEvent.compositionStart(editor);
  editor.textContent = "拼音";
  fireEvent.input(editor, {
    inputType: "insertCompositionText",
    isComposing: true,
  });
  remoteEdit((value) => value.insert(1, "X"));
  expect(text().toString()).toBe("aXb");
  expect(editor.textContent).toBe("拼音");

  fireEvent.compositionEnd(editor, { data: "" });
  editor.textContent = "ab";
  fireEvent.input(editor, { inputType: "insertText", isComposing: false });
  act(() => vi.runOnlyPendingTimers());
  fireEvent.blur(editor);
  expect(text().toString()).toBe("aXb");
  expect(editor.textContent).toBe("aXb");
  expect(controller.undoCount).toBe(1);
});

it("limits only the newly committed composition text by code point", () => {
  vi.useFakeTimers();
  const { controller, remoteEdit, text } = room("a🙂");
  const { editor, onLimit } = openEditor(controller, 3);
  select(editor, 0, 1);
  fireEvent.compositionStart(editor);
  editor.textContent = "候选🙂";
  fireEvent.input(editor, {
    inputType: "insertCompositionText",
    isComposing: true,
  });
  remoteEdit((value) => value.insert(value.length, "X"));
  expect(onLimit).not.toHaveBeenCalled();
  expect(editor.textContent).toBe("候选🙂");
  finishComposition(editor, "候选");
  expect(text().toString()).toBe("候🙂X");
  expect(onLimit).toHaveBeenCalledOnce();
});

it.each(["typing", "composition"])(
  "replaces a selection without expanding over-limit merged text during %s",
  (mode) => {
    vi.useFakeTimers();
    const suffix = "字".repeat(199);
    const { controller, remoteEdit, text } = room("a" + suffix);
    const { editor, onLimit } = openEditor(controller, 200);
    if (mode === "composition") {
      select(editor, 0, 1);
      fireEvent.compositionStart(editor);
      editor.textContent = "候选" + suffix;
      fireEvent.input(editor, {
        inputType: "insertCompositionText",
        isComposing: true,
      });
      remoteEdit((value) => value.insert(value.length, "X"));
      finishComposition(editor, "候选");
    } else {
      remoteEdit((value) => value.insert(value.length, "X"));
      select(editor, 0, 1);
      fireEvent(
        editor,
        new InputEvent("beforeinput", {
          inputType: "insertText",
          bubbles: true,
          cancelable: true,
          data: "候选",
        }),
      );
      editor.textContent = "候选" + suffix + "X";
      select(editor, 2);
      fireEvent.input(editor, { inputType: "insertText" });
    }
    const expected = "候" + suffix + "X";
    expect(text().toString()).toBe(expected);
    expect(editor.textContent).toBe(expected);
    expect(onLimit).toHaveBeenCalledOnce();
    fireEvent.blur(editor);
    expect(controller.undo()).toBe(true);
    expect(text().toString()).toBe("a" + suffix + "X");
  },
);

it("pastes only plain text and blocks rich beforeinput commands", () => {
  const { controller, text } = room("ab");
  const { editor } = openEditor(controller);
  select(editor, 1);
  const getData = vi.fn((type: string) =>
    type === "text/plain"
      ? "贴\r\n🙂"
      : '<span style="color:red">ignored</span><script>fixture</script>',
  );
  fireEvent.paste(editor, { clipboardData: { getData } });
  expect(getData.mock.calls).toEqual([["text/plain"]]);
  expect(text().toString()).toBe("a贴\n🙂b");
  expect(editor.querySelector("script, [style], span")).toBeNull();
  for (const inputType of ["formatBold", "formatItalic", "insertFromDrop"]) {
    const event = new InputEvent("beforeinput", {
      inputType,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(editor, event);
    expect(event.defaultPrevented).toBe(true);
  }
});

it("takes the smallest Unicode-safe edit and keeps the caret across a remote insertion", () => {
  const { controller, remoteEdit, text } = room("A🙂B");
  const { editor } = openEditor(controller);
  editor.textContent = "A🚀B";
  select(editor, 3);
  fireEvent.input(editor, { inputType: "insertText" });
  expect(text().toString()).toBe("A🚀B");
  expect(document.getSelection()?.anchorOffset).toBe(3);

  remoteEdit((value) => value.insert(0, "R"));
  expect(editor.textContent).toBe("RA🚀B");
  expect(document.getSelection()?.anchorOffset).toBe(4);
});

it.each([
  ["deleteContentBackward", 1, 0, 1, "a", 0, "Xa"],
  ["insertText", 0, 0, 0, "aaa", 1, "aaXa"],
] as const)(
  "uses the actual %s range within repeated text",
  (type, before, start, end, value, after, expected) => {
    const { controller, remoteEdit, text } = room("aa");
    const { editor } = openEditor(controller);
    select(editor, before);
    const target = document.createRange();
    target.setStart(editor.firstChild!, start);
    target.setEnd(editor.firstChild!, end);
    const event = new InputEvent("beforeinput", {
      inputType: type,
      bubbles: true,
    });
    Object.defineProperty(event, "getTargetRanges", { value: () => [target] });
    fireEvent(editor, event);
    editor.textContent = value;
    select(editor, after);
    fireEvent.input(editor, { inputType: type });
    remoteEdit((peer) => peer.insert(1, "X"));
    expect(text().toString()).toBe(expected);
  },
);

it("uses the resulting caret when backspace supplies no target range", () => {
  const { controller, remoteEdit, text } = room("aa");
  const { editor } = openEditor(controller);
  select(editor, 1);
  fireEvent(
    editor,
    new InputEvent("beforeinput", {
      inputType: "deleteContentBackward",
      bubbles: true,
    }),
  );
  editor.textContent = "a";
  select(editor, 0);
  fireEvent.input(editor, { inputType: "deleteContentBackward" });
  remoteEdit((peer) => peer.insert(1, "X"));
  expect(text().toString()).toBe("Xa");
});

it("routes editor shortcuts to the active text session only", () => {
  const { controller, text, doc } = room("ab");
  controller.performCanvasAction(() =>
    getRoomRoots(doc).elements.get("note")?.set("color", "pink"),
  );
  const { editor, onExit } = openEditor(controller);
  editor.textContent = "abX";
  select(editor, 3);
  fireEvent.input(editor, { inputType: "insertText" });
  fireEvent.keyDown(editor, { key: "z", ctrlKey: true });
  fireEvent.keyDown(editor, { key: "z", ctrlKey: true });
  expect(text().toString()).toBe("ab");
  expect(getRoomRoots(doc).elements.get("note")?.get("color")).toBe("pink");
  fireEvent.keyDown(editor, { key: "Z", ctrlKey: true, shiftKey: true });
  expect(text().toString()).toBe("abX");
  fireEvent.blur(editor);
  expect(onExit).toHaveBeenCalledWith("blur");
});

it("disables the editor when a remote peer removes its target mid-composition", () => {
  vi.useFakeTimers();
  const { controller, remoteDelete, doc } = room("ab");
  const { editor, onExit } = openEditor(controller);
  select(editor, 0, 1);
  fireEvent.compositionStart(editor);
  editor.textContent = "候b";
  remoteDelete();
  fireEvent.compositionEnd(editor, { data: "候" });
  act(() => vi.runOnlyPendingTimers());
  expect(onExit).toHaveBeenCalledWith("target-removed");
  expect(editor.getAttribute("contenteditable")).toBe("false");
  expect(getRoomRoots(doc).elements.has("note")).toBe(false);
  expect(controller.undo()).toBe(false);
});
