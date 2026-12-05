import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "../../../lib/api-error.ts";
import { askAgainWhenBusy, createLimiter } from "./limiter.ts";

describe("createLimiter", () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => { resolve = r; });
    return { promise, resolve };
  };

  it("never runs more than its limit at once, and runs every task", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let most = 0;
    const gates = Array.from({ length: 5 }, deferred);
    const all = Promise.all(gates.map((g, i) => limit(async () => {
      running++;
      most = Math.max(most, running);
      await g.promise;
      running--;
      return i;
    })));
    for (const g of gates) { await Promise.resolve(); g.resolve(); await new Promise((r) => setTimeout(r, 0)); }
    expect(await all).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
  });

  it("passes a failure on and keeps going", async () => {
    const limit = createLimiter(1);
    await expect(limit(() => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await limit(() => Promise.resolve("next"))).toBe("next");
  });

});

describe("askAgainWhenBusy", () => {
  const busy = () => new ApiClientError(503, "ai_busy", "busy");
  const setup = (going = () => true) => {
    const pauses: number[] = [];
    const onBusy = vi.fn();
    const limit = askAgainWhenBusy(createLimiter(2), { onBusy, going, sleep: async (ms) => { pauses.push(ms); } });
    return { limit, pauses, onBusy };
  };

  it("asks again after 2 s while the server is busy, then returns the answer", async () => {
    const { limit, pauses, onBusy } = setup();
    const task = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValue("done");
    expect(await limit(task)).toBe("done");
    expect(task).toHaveBeenCalledTimes(3);
    expect(onBusy).toHaveBeenCalledTimes(2);
    expect(pauses).toEqual([2000, 2000]);
  });

  it("lets any other failure through at once", async () => {
    const { limit, pauses, onBusy } = setup();
    const down = new ApiClientError(503, "ai_unavailable", "down");
    await expect(limit(() => Promise.reject(down))).rejects.toBe(down);
    expect(onBusy).not.toHaveBeenCalled();
    expect(pauses).toEqual([]);
  });

  it("does not ask again when the round went away during the pause", async () => {
    let going = true;
    const limit = askAgainWhenBusy(createLimiter(2), { onBusy: vi.fn(), going: () => going, sleep: async () => { going = false; } });
    const task = vi.fn().mockRejectedValue(busy());
    await expect(limit(task)).rejects.toMatchObject({ code: "ai_busy" });
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("stops asking once the round is gone", async () => {
    let going = true;
    const { limit } = setup(() => going);
    const task = vi.fn().mockImplementation(() => { going = false; return Promise.reject(busy()); });
    await expect(limit(task)).rejects.toMatchObject({ code: "ai_busy" });
    expect(task).toHaveBeenCalledTimes(1);
  });
});
