import { describe, expect, test } from "bun:test";
import { createSlot } from "../src/gate";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("gate", () => {
  test("a queued ask waits and is promoted exactly once when the lease is released", async () => {
    const slot = createSlot();
    const first = await slot.acquireSlot();
    let promotions = 0;
    const secondPromise = slot.acquireSlot().then((lease) => {
      promotions += 1;
      return lease;
    });
    await sleep(5);
    expect(promotions).toBe(0);
    first.release();
    const second = await secondPromise;
    expect(promotions).toBe(1);
    second.release();
  });

  test("stale releases are no-ops: a dialog can never free another dialog's slot (BUG-10)", async () => {
    const slot = createSlot();
    const a = await slot.acquireSlot();
    const bPromise = slot.acquireSlot();
    a.release();
    const b = await bPromise;
    a.release();
    let cAcquired = false;
    const cPending = slot.acquireSlot().then((lease) => {
      cAcquired = true;
      return lease;
    });
    await sleep(5);
    expect(cAcquired).toBe(false);
    b.release();
    const c = await cPending;
    expect(cAcquired).toBe(true);
    c.release();
  });

  test("drainQueue rejects waiters but leaves the active lease intact (BUG-10)", async () => {
    const slot = createSlot();
    const a = await slot.acquireSlot();
    let bRejected = false;
    const bPending = slot.acquireSlot().catch(() => {
      bRejected = true;
    });
    slot.drainQueue(new DOMException("Session closed", "AbortError"));
    await bPending;
    expect(bRejected).toBe(true);
    let cAcquired = false;
    const cPending = slot.acquireSlot().then((lease) => {
      cAcquired = true;
      return lease;
    });
    await sleep(5);
    expect(cAcquired).toBe(false);
    a.release();
    const c = await cPending;
    expect(cAcquired).toBe(true);
    c.release();
  });

  test("an already-aborted signal rejects immediately and takes no slot (BUG-11)", async () => {
    const slot = createSlot();
    const controller = new AbortController();
    controller.abort();
    await expect(slot.acquireSlot(controller.signal)).rejects.toThrow("Aborted");
    const free = await slot.acquireSlot();
    free.release();
  });

  test("abort while queued rejects and leaves the queue consistent", async () => {
    const slot = createSlot();
    const a = await slot.acquireSlot();
    const controller = new AbortController();
    let rejected = false;
    const pending = slot.acquireSlot(controller.signal).catch((err) => {
      rejected = true;
      void err;
    });
    await sleep(5);
    controller.abort();
    await pending;
    expect(rejected).toBe(true);
    a.release();
    const next = await slot.acquireSlot();
    next.release();
  });

  test("non-abort drain errors reject queued waiters", async () => {
    const slot = createSlot();
    const a = await slot.acquireSlot();
    const error = new Error("shutdown");
    let seen: unknown;
    const pending = slot.acquireSlot().catch((err) => {
      seen = err;
    });
    slot.drainQueue(error);
    await pending;
    expect(seen).toBe(error);
    a.release();
  });

  test("two slots are independent (per-extension-instance gating)", async () => {
    const slotA = createSlot();
    const slotB = createSlot();
    const a = await slotA.acquireSlot();
    const b = await slotB.acquireSlot();
    a.release();
    b.release();
  });
});
