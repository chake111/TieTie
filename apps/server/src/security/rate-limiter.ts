import type { Clock } from "../clock.js";
import type { readConfig } from "../config.js";

const minute = 60_000;
const day = 24 * 60 * minute;

export class TokenBucket {
  #credits: number;
  #last: number;

  constructor(
    private readonly capacity: number,
    private readonly perMs: number,
    now: number,
  ) {
    this.#credits = capacity;
    this.#last = now;
  }

  take(now: number): number {
    if (now > this.#last) {
      this.#credits = Math.min(
        this.capacity,
        this.#credits + (now - this.#last) * this.perMs,
      );
      this.#last = now;
    }
    if (this.#credits < 1) return (1 - this.#credits) / this.perMs;
    this.#credits -= 1;
    return 0;
  }
}

class KeyedBuckets {
  readonly #entries = new Map<string, { bucket: TokenBucket; last: number }>();
  #sweepAt = 0;
  readonly #refillMs: number;

  constructor(
    private readonly capacity: number,
    private readonly perMs: number,
  ) {
    this.#refillMs = capacity / perMs;
  }

  take(key: string, now: number): number {
    if (now >= this.#sweepAt) {
      for (const [entry, state] of this.#entries) {
        if (now - state.last >= this.#refillMs) this.#entries.delete(entry);
      }
      this.#sweepAt = now + minute;
    }
    let state = this.#entries.get(key);
    if (!state) {
      state = {
        bucket: new TokenBucket(this.capacity, this.perMs, now),
        last: now,
      };
      this.#entries.set(key, state);
    }
    state.last = Math.max(state.last, now);
    return state.bucket.take(now);
  }
}

export class RateLimits {
  readonly #created = new Map<string, number[]>();
  readonly #lookups: KeyedBuckets;
  readonly #handshakes: KeyedBuckets;
  #sweepAt = 0;

  constructor(
    private readonly config: ReturnType<typeof readConfig>,
    private readonly clock: Clock,
  ) {
    this.#lookups = new KeyedBuckets(20, config.getRoomRatePerMinute / minute);
    this.#handshakes = new KeyedBuckets(
      10,
      config.wsHandshakeRatePerMinute / minute,
    );
  }

  creationDelay(key: string): number {
    const now = this.clock.now();
    if (now >= this.#sweepAt) {
      for (const [entry, times] of this.#created) {
        if ((times.at(-1) ?? 0) <= now - day) this.#created.delete(entry);
      }
      this.#sweepAt = now + minute;
    }
    const times = (this.#created.get(key) ?? []).filter(
      (time) => time > now - day,
    );
    const minuteAt = times.at(-this.config.createRoomRatePerMinute);
    const dayAt = times.at(-this.config.createRoomRatePerDay);
    const delay = Math.max(
      0,
      (minuteAt ?? -Infinity) + minute - now,
      (dayAt ?? -Infinity) + day - now,
    );
    if (!delay) times.push(now);
    this.#created.set(key, times);
    return delay;
  }

  lookupDelay(key: string): number {
    return this.#lookups.take(key, this.clock.now());
  }

  handshakeDelay(key: string): number {
    return this.#handshakes.take(key, this.clock.now());
  }

  sessionBuckets() {
    const now = this.clock.now();
    return {
      awarenessBucket: new TokenBucket(
        40,
        this.config.awarenessRatePerSecond / 1_000,
        now,
      ),
      syncBucket: new TokenBucket(
        100,
        this.config.syncRatePerSecond / 1_000,
        now,
      ),
    };
  }
}

export function retrySeconds(delay: number): number {
  return Math.max(1, Math.ceil(delay / 1_000));
}
