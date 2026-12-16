import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepBeating } from "./heartbeat";

describe("worker heartbeat on its own timer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps beating while a long round is still running", async () => {
    const beat = vi.fn(async () => {});
    const stop = keepBeating(beat, 30_000);
    // A round that takes 5 minutes (e.g. discovery after a start): nothing here waits for it.
    const round = new Promise((r) => setTimeout(r, 300_000));
    await vi.advanceTimersByTimeAsync(299_000);
    expect(beat).toHaveBeenCalledTimes(10); // at 0 s, then every 30 s; never 90 s without one
    await vi.advanceTimersByTimeAsync(1_000);
    await round;
    stop();
  });

  it("never writes twice at once when the database is slow", async () => {
    let calls = 0;
    const beat = vi.fn(() => {
      calls++;
      return new Promise<void>((r) => setTimeout(r, 70_000));
    });
    const stop = keepBeating(beat, 30_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(1); // ticks at 30 s and 60 s are skipped while the first write runs
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(2); // first write ended at 70 s; the 90 s tick writes again
    stop();
  });

  it("logs a failed beat and tries again at the next tick", async () => {
    const log = vi.fn();
    const beat = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("connection refused"))
      .mockResolvedValue(undefined);
    const stop = keepBeating(beat, 30_000, log);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(log).toHaveBeenCalledWith("heartbeat failed: connection refused");
    expect(beat).toHaveBeenCalledTimes(2);
    stop();
  });

  it("stops when the worker stops", async () => {
    const beat = vi.fn(async () => {});
    const stop = keepBeating(beat, 30_000);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(beat).toHaveBeenCalledTimes(1);
  });
});
