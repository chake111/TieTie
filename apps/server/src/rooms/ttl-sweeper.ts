import type { Clock } from "../clock.js";
import type { readConfig } from "../config.js";
import type { RoomManager } from "./room-manager.js";

export function roomTtls(config: ReturnType<typeof readConfig>) {
  const idle =
    config.roomIdleTtlSeconds === undefined
      ? config.instance.roomIdleTtlDays * 86_400_000
      : config.roomIdleTtlSeconds * 1000;
  return {
    idle,
    empty: Math.min(idle, config.instance.emptyRoomTtlHours * 3_600_000),
  };
}

export class TtlSweeper {
  #cancel: (() => void) | undefined;

  constructor(
    private readonly rooms: RoomManager,
    private readonly config: ReturnType<typeof readConfig>,
    private readonly clock: Clock,
    private readonly report: (removed: number | undefined) => void,
  ) {}

  start(): void {
    if (this.#cancel || roomTtls(this.config).idle === 0) return;
    this.#cancel = this.clock.setTimeout(
      this.#tick,
      this.config.sweeperIntervalMs,
    );
  }

  stop(): void {
    this.#cancel?.();
    this.#cancel = undefined;
  }

  #tick = () => {
    this.#cancel = undefined;
    try {
      const removed = this.rooms.sweepExpiredRooms();
      if (removed > 0) this.report(removed);
    } catch {
      this.report(undefined);
    } finally {
      if (!this.rooms.stopping) this.start();
    }
  };
}
