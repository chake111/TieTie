import { expect, it } from "vitest";
import { systemClock } from "../clock.js";
import { readConfig } from "../config.js";
import { RateLimits, retrySeconds } from "./rate-limiter.js";

it("applies rolling creation limits without extending a window on rejection", () => {
  let now = 0;
  const limits = new RateLimits(readConfig({}), {
    ...systemClock,
    now: () => now,
  });
  for (let minute = 0; minute < 6; minute++) {
    now = minute * 60000;
    for (let i = 0; i < 10; i++) expect(limits.creationDelay("a")).toBe(0);
    if (minute < 5) expect(limits.creationDelay("a")).toBe(60000);
  }
  expect(limits.creationDelay("b")).toBe(0);
  const day = 86400000;
  expect(limits.creationDelay("a")).toBe(day - now);
  now = day - 1;
  expect(retrySeconds(limits.creationDelay("a"))).toBe(1);
  now = day;
  expect(limits.creationDelay("a")).toBe(0);
});

it("isolates bursts and replenishes at the configured rates", () => {
  let now = 0;
  const limits = new RateLimits(readConfig({}), {
    ...systemClock,
    now: () => now,
  });
  const session = limits.sessionBuckets();
  for (const [take, burst, delay] of [
    [() => limits.lookupDelay("a"), 20, 1000],
    [() => limits.handshakeDelay("a"), 10, 2000],
    [() => session.awarenessBucket.take(now), 40, 40],
    [() => session.syncBucket.take(now), 100, 25],
  ] as const) {
    for (let i = 0; i < burst; i++) expect(take()).toBe(0);
    expect(take()).toBe(delay);
    now += delay;
    expect(take()).toBe(0);
    expect(take()).toBe(delay);
  }
  expect(limits.sessionBuckets().syncBucket.take(now)).toBe(0);
});
