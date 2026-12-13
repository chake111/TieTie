import { setTimeout as delay } from "node:timers/promises";
import {
  FrameType,
  MAX_WS_FRAME_BYTES,
} from "../../packages/shared/src/protocol";
import {
  addNote,
  controlNetwork,
  createBoard,
  editor,
  expect,
  lastWrite,
  notes,
  noteText,
  revealNoteStart,
  openBoard,
  test,
  waitForAck,
  watchFrames,
  withGuest,
} from "./helpers/board";

const token = (sequence: number) =>
  "[" + sequence.toString().padStart(2, "0") + "]";

test.describe.configure({ mode: "serial" });

test("merges same-tab offline edits, reconnects both active tabs, and flushes on SIGTERM", async ({
  browser,
  baseURL,
  stack,
}, info) => {
  test.setTimeout(65_000);
  let room = "";
  await withGuest(browser, baseURL, async (a) => {
    const network = await controlNetwork(a);
    const aWire = watchFrames(a);
    room = await createBoard(a);
    await withGuest(browser, baseURL, async (b) => {
      const bWire = watchFrames(b);
      await openBoard(b, room);
      await network.disconnect();
      await expect(a.getByRole("alert")).toContainText("正在重新连接");
      await addNote(a, 200, 230, "A 离线新增");
      await addNote(b, 630, 230, "B 在线新增");
      await expect(a.getByRole("alert")).toContainText("关闭页面将丢失");
      await Promise.all([
        a.waitForEvent("dialog", { timeout: 5000 }).then(async (dialog) => {
          expect(dialog.type()).toBe("beforeunload");
          await dialog.dismiss();
        }),
        a.close({ runBeforeUnload: true }),
      ]);
      await expect(notes(a)).toHaveCount(1);
      await expect(notes(b)).toHaveCount(1);
      await network.reconnect();
      for (const page of [a, b]) {
        await expect(notes(page).filter({ hasText: "A 离线新增" })).toHaveCount(
          1,
          { timeout: 12_000 },
        );
        await expect(notes(page).filter({ hasText: "B 在线新增" })).toHaveCount(
          1,
        );
        await expect(notes(page)).toHaveCount(2);
      }
      expect(
        await a.evaluate(() =>
          window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
        ),
      ).toBe(true);

      const handshakes = ({ received }: ReturnType<typeof watchFrames>) =>
        received.filter(
          (frame) =>
            frame.type === FrameType.CTRL &&
            frame.message.type === "SESSION_READY",
        ).length;
      const aPrior = handshakes(aWire);
      const bPrior = handshakes(bWire);
      await stack.restart();
      await expect
        .poll(() => handshakes(aWire), { timeout: 18_000 })
        .toBeGreaterThan(aPrior);
      await expect
        .poll(() => handshakes(bWire), { timeout: 18_000 })
        .toBeGreaterThan(bPrior);
      for (const page of [a, b]) {
        await expect(
          page.getByRole("status").filter({ hasText: "在线" }),
        ).toBeVisible();
        await expect(notes(page)).toHaveCount(2);
      }
      const beforeStop = { sent: bWire.sent.length, acks: bWire.acks.length };
      await addNote(b, 200, 480, "停机前已确认");
      await waitForAck(
        bWire,
        lastWrite(bWire.sent.slice(beforeStop.sent)),
        beforeStop.acks,
      );
      await expect(notes(a)).toHaveCount(3);
    });
  });

  const stopped = await stack.terminate();
  expect(stopped.exitCode).toBe(0);
  expect(stopped.elapsedMs).toBeLessThanOrEqual(5000);
  console.log(`SIGTERM elapsed ms: ${stopped.elapsedMs}`);
  info.annotations.push({
    type: "SIGTERM",
    description: stopped.elapsedMs + " ms",
  });
  await stack.start();
  await withGuest(browser, baseURL, async (fresh) => {
    await openBoard(fresh, room);
    await expect(notes(fresh)).toHaveCount(3);
    for (const title of ["A 离线新增", "B 在线新增", "停机前已确认"]) {
      await expect(notes(fresh).filter({ hasText: title })).toHaveCount(1);
    }
  });
});

test("retains every acknowledged edit older than three seconds after SIGKILL", async ({
  browser,
  baseURL,
  stack,
}, info) => {
  test.setTimeout(55_000);
  let room = "";
  const acknowledgements: { sequence: number; at: number }[] = [];
  let killedAt = 0;
  await withGuest(browser, baseURL, async (a) => {
    const wire = watchFrames(a);
    room = await createBoard(a);
    const entry = await addNote(a, 200, 230, "序号 ");
    await entry.dblclick({ position: { x: 28, y: 28 } });
    await expect(editor(a)).toBeFocused();
    await editor(a).press("End");
    const began = Date.now();
    for (let sequence = 1; sequence <= 10; sequence++) {
      await delay(Math.max(0, began + sequence * 1000 - Date.now()));
      const previous = lastWrite(wire.sent);
      await a.keyboard.insertText(token(sequence));
      await expect.poll(() => lastWrite(wire.sent)).toBeGreaterThan(previous);
      const at = await waitForAck(wire, lastWrite(wire.sent));
      acknowledgements.push({ sequence, at });
    }
    const killed = await stack.kill();
    expect(killed.exitCode).toBe(137);
    expect(killed.confirmedAtMs).toBeGreaterThanOrEqual(
      acknowledgements.at(-1)!.at,
    );
    killedAt = killed.confirmedAtMs;
  });

  const required = acknowledgements.filter(({ at }) => at <= killedAt - 3000);
  expect(required.length).toBeGreaterThan(0);
  await stack.start();
  await withGuest(browser, baseURL, async (fresh) => {
    await openBoard(fresh, room);
    await expect(notes(fresh)).toHaveCount(1);
    const persisted = await noteText(notes(fresh).first()).textContent();
    expect(persisted).toBeTruthy();
    const retained = acknowledgements.filter(({ sequence }) =>
      persisted?.includes(token(sequence)),
    );
    expect(retained.map(({ sequence }) => sequence)).toEqual(
      acknowledgements
        .slice(0, retained.length)
        .map(({ sequence }) => sequence),
    );
    const missing = acknowledgements.slice(retained.length);
    const rpoMs = missing.length ? killedAt - missing[0]!.at : 0;
    expect(retained.length).toBeGreaterThanOrEqual(required.length);
    expect(rpoMs).toBeLessThanOrEqual(3000);
    const report = `ACK 1–10; required 1–${required.at(-1)!.sequence}; retained 1–${retained.at(-1)!.sequence}; RPO upper bound ms ${rpoMs}`;
    console.log(report);
    info.annotations.push({ type: "SIGKILL", description: report });
  });
});

test("reassembles offline writes and a fresh snapshot exceeding 64 KiB", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(65_000);
  const bodies = Array.from(
    { length: 12 },
    (_, index) => token(index + 1) + "字".repeat(1900),
  );
  await withGuest(browser, baseURL, async (a) => {
    const network = await controlNetwork(a);
    const wire = watchFrames(a);
    const room = await createBoard(a);
    for (let index = 0; index < bodies.length; index++) {
      await addNote(
        a,
        105 + (index % 4) * 275,
        140 + Math.floor(index / 4) * 210,
      );
    }
    await waitForAck(wire, lastWrite(wire.sent));
    await network.disconnect();
    const banner = a.getByRole("alert");
    await expect(banner).toBeVisible();
    // Edge placement pans the canvas. Fit all rows below the offline notice.
    await a.getByRole("button", { name: "自适应全览" }).click();
    const noticeBottom = await banner.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    const firstTop = await notes(a)
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(firstTop).toBeGreaterThan(noticeBottom);
    for (const [index, body] of bodies.entries()) {
      const note = notes(a).nth(index);
      await revealNoteStart(note);
      await note.dblclick({ position: { x: 30, y: 25 } });
      await editor(a).fill(body);
      await editor(a).press("Escape");
      await expect(noteText(note)).toHaveText(body);
      // Dismiss the long note's side toolbar before editing its neighbour.
      await a.keyboard.press("Escape");
    }
    const sentBefore = wire.sent.length;
    const acksBefore = wire.acks.length;
    await network.reconnect();
    const large = (frames: typeof wire.sent, clientWrite: boolean) =>
      frames.filter(
        (frame) =>
          frame.type === FrameType.SYNC_CHUNK &&
          frame.clientSeq > 0 === clientWrite &&
          frame.totalBytes > MAX_WS_FRAME_BYTES,
      );
    await expect
      .poll(() => large(wire.sent.slice(sentBefore), true).length, {
        timeout: 12_000,
      })
      .toBeGreaterThanOrEqual(2);
    const chunks = large(wire.sent.slice(sentBefore), true);
    await waitForAck(wire, lastWrite(chunks), acksBefore);
    await withGuest(browser, baseURL, async (fresh) => {
      // Observe the native handshake through Caddy, without routing this socket.
      await fresh.addInitScript(() => {
        window.WebSocket = new Proxy(window.WebSocket, {
          construct(Native, args) {
            const socket = Reflect.construct(Native, args) as WebSocket;
            socket.addEventListener("open", () => {
              document.documentElement.dataset.wsExtensions = socket.extensions;
            });
            return socket;
          },
        });
      });
      const inbound = watchFrames(fresh);
      await openBoard(fresh, room);
      await expect
        .poll(() => large(inbound.received, false).length)
        .toBeGreaterThanOrEqual(2);
      const deflate = await fresh.evaluate(() =>
        document.documentElement.dataset.wsExtensions
          ?.split(",")
          .map((extension) => extension.split(";").map((part) => part.trim()))
          .find(([name]) => name === "permessage-deflate"),
      );
      expect(deflate).toEqual(
        expect.arrayContaining([
          "server_no_context_takeover",
          "client_no_context_takeover",
        ]),
      );
      await expect(notes(fresh).locator(".note-text")).toHaveText(bodies);
    });
    await expect(notes(a).locator(".note-text")).toHaveText(bodies);
    expect(lastWrite(large(wire.sent.slice(sentBefore), true))).toBe(1);
  });
});
