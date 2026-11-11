import { describe, expect, test } from "bun:test";
import { createAskUserQuestionDefinition } from "../index";
import { createSlot } from "../src/gate";
import { textOf } from "./helpers";

const def = createAskUserQuestionDefinition();

const validParams = {
  questions: [
    {
      id: "a",
      header: "DB?",
      question: "DB?",
      options: [
        { label: "SQLite", value: "sqlite" },
        { label: "Postgres", value: "pg" },
      ],
      recommended: 0,
    },
  ],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function stubUi() {
  let mounted = false;
  let resolveDone!: (value: unknown) => void;
  const notifications: Array<[string, string]> = [];
  const resultPromise = new Promise<unknown>((resolve) => {
    resolveDone = resolve;
  });
  const ui = {
    notify: (message: string, level: string) => {
      notifications.push([message, level]);
    },
    custom: (factory: unknown) => {
      (factory as (tui: unknown, theme: unknown, kb: unknown, done: (v: unknown) => void) => void)(
        { requestRender: () => {} },
        { fg: (_c: string, t: string) => t, bold: (t: string) => t } as never,
        null,
        resolveDone,
      );
      mounted = true;
      return resultPromise;
    },
  };
  return { ui, isMounted: () => mounted, finish: resolveDone, notifications };
}

describe("tool lifecycle", () => {
  test("validation failures return isError with a precise message (BUG-12)", async () => {
    const res = await def.execute(
      "t1",
      { questions: [{ question: "Q", header: "Solo", options: [{ label: "Solo" }] }] } as never,
      undefined,
      undefined,
      { hasUI: true } as never,
    );
    expect(res.isError).toBe(true);
    expect(res.details?.error).toContain("2 and 5");
  });

  test("no-UI runs return isError (BUG-12)", async () => {
    const res = await def.execute("t2", validParams as never, undefined, undefined, {
      hasUI: false,
    } as never);
    expect(res.isError).toBe(true);
    expect(res.details?.error).toBe("UI not available");
  });

  test("prepareArguments preserves multi so the dialog can offer multi-select (BUG-16)", () => {
    const prepared = def.prepareArguments?.({
      questions: [
        { question: "Pick", options: [{ label: "A" }, { label: "B" }], multiSelect: true },
      ],
    }) as never;
    const first = (prepared as { questions: Array<Record<string, unknown>> }).questions[0];
    expect(first?.multi).toBe(true);
  });

  test("abort closes an already-open dialog and releases the slot (BUG-09)", async () => {
    const slot = createSlot();
    const toolDef = createAskUserQuestionDefinition({ slot });
    const controller = new AbortController();
    const { ui, isMounted, finish } = stubUi();
    const exec = toolDef.execute("t4", validParams as never, controller.signal, undefined, {
      hasUI: true,
      ui,
    } as never);
    for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
    expect(isMounted()).toBe(true);
    controller.abort();
    const res = await exec;
    expect(res.details?.cancelled).toBe(true);
    expect(textOf(res)).toContain("cancelled");
    expect(finish).toBeDefined();
    const lease = await slot.acquireSlot();
    lease.release();
  });

  test("abort while queued returns cancelled-before-display and never mounts (BUG-11 via tool)", async () => {
    const slot = createSlot();
    const toolDef = createAskUserQuestionDefinition({ slot });
    const held = await slot.acquireSlot();
    const controller = new AbortController();
    const { ui, isMounted } = stubUi();
    const exec = toolDef.execute("t5", validParams as never, controller.signal, undefined, {
      hasUI: true,
      ui,
    } as never);
    await sleep(5);
    controller.abort();
    const res = await exec;
    expect(res.details?.cancelled).toBe(true);
    expect(isMounted()).toBe(false);
    held.release();
    const lease = await slot.acquireSlot();
    lease.release();
  });

  test("cancel resolves with content for the model and structured details (single)", async () => {
    const { ui, isMounted, finish } = stubUi();
    const exec = def.execute("t6", validParams as never, undefined, undefined, {
      hasUI: true,
      ui,
    } as never);
    for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
    finish(null);
    const res = await exec;
    expect(res.content[0]?.type).toBe("text");
    expect(res.details?.cancelled).toBe(true);
  });

  test("notification state: waiting on ask, answer received on completion", async () => {
    const { ui, isMounted, finish, notifications } = stubUi();
    const exec = def.execute("t7", validParams as never, undefined, undefined, {
      hasUI: true,
      ui,
    } as never);
    for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
    expect(notifications).toEqual([["AskUserQuestion: waiting for your answer...", "info"]]);
    finish({ results: [{ id: "a", selectedLabels: ["SQLite"] }] });
    const res = await exec;
    expect(res.details?.results).toHaveLength(1);
    expect(notifications).toEqual([
      ["AskUserQuestion: waiting for your answer...", "info"],
      ["AskUserQuestion: answer received", "info"],
    ]);
  });
});
