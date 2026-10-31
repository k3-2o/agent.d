import { describe, expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { componentFor } from "../src/dialog";
import type { DialogResult } from "../src/types";
import { executeWith, plainTheme, send, textOf, type DialogComponent } from "./helpers";

function single(question: unknown) {
  return {
    questions: [question],
  };
}

describe("dialog interactions", () => {
  test("Enter picks the recommended option even when it is not option 0", async () => {
    const res = await executeWith(
      single({
        id: "a",
        question: "DB?",
        options: [{ label: "SQLite" }, { label: "Postgres" }],
        recommended: 1,
      }),
      async (component) => {
        component.render(80);
        send(component, "enter");
      },
    );
    expect(textOf(res)).toBe("User selected: Postgres");
    expect(res.details.results[0]?.selectedLabels).toEqual(["Postgres"]);
  });

  test("down then enter picks the second option", async () => {
    const res = await executeWith(
      single({ id: "a", question: "DB?", options: [{ label: "SQLite" }, { label: "Postgres" }] }),
      async (component) => {
        component.render(80);
        send(component, "down");
        send(component, "enter");
      },
    );
    expect(textOf(res)).toBe("User selected: Postgres");
  });

  test("escape cancels the whole dialog", async () => {
    const res = await executeWith(
      single({ id: "a", question: "DB?", options: [{ label: "SQLite" }, { label: "Postgres" }] }),
      async (component) => {
        component.render(80);
        send(component, "esc");
      },
    );
    expect(res.details.cancelled).toBe(true);
    expect(textOf(res)).toContain("cancelled");
  });

  test("batched questions: enter advances with tab, then submits", async () => {
    const res = await executeWith(
      {
        questions: [
          { id: "q1", question: "First", options: [{ label: "One" }, { label: "Two" }] },
          { id: "q2", question: "Second", options: [{ label: "X" }, { label: "Y" }] },
        ],
      },
      async (component) => {
        component.render(80);
        send(component, "enter");
        send(component, "tab");
        send(component, "enter");
      },
    );
    expect(res.details.results).toHaveLength(2);
    expect(textOf(res)).toBe("User answers:\nq1: One\nq2: X");
  });
});

describe("timeout", () => {
  function fakeClock(initial = 0) {
    let nowValue = initial;
    let nextId = 1;
    const fns = new Map<number, () => void>();
    return {
      clock: {
        now: () => nowValue,
        setInterval: (fn: () => void) => {
          const id = nextId++;
          fns.set(id, fn);
          return id;
        },
        clearInterval: (id: number) => {
          fns.delete(id);
        },
      },
      advance(ms: number) {
        nowValue += ms;
        for (const fn of [...fns.values()]) fn();
      },
    };
  }

  function mount(
    questions: Parameters<typeof componentFor>[0],
    clock: ReturnType<typeof fakeClock>["clock"],
    timeoutMs = 5000,
  ) {
    const doneCalls: Array<DialogResult | null> = [];
    const component = componentFor(questions, {
      timeoutMs,
      tui: { requestRender: () => {} } as never,
      theme: plainTheme,
      clock,
      done: (r) => doneCalls.push(r),
    }) as unknown as DialogComponent;
    component.render(80);
    return { component, doneCalls };
  }

  const twoOption = (id: string, question: string, recommended?: number) => ({
    id,
    question,
    options: [
      { label: "A", value: "A" },
      { label: "B", value: "B" },
    ],
    multi: false,
    ...(recommended !== undefined ? { recommended } : {}),
  });

  test("auto-selects the recommended option and flags it, deterministically", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount([twoOption("a", "Q?")], clock);
    expect(doneCalls).toHaveLength(0);
    advance(3000);
    expect(doneCalls).toHaveLength(0);
    advance(3000);
    expect(doneCalls).toHaveLength(1);
    expect(doneCalls[0]?.results[0]?.selectedLabels).toEqual([]);
    component.dispose();
  });

  test("timeout without recommended never auto-picks option 0 (BUG-04)", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount([twoOption("a", "Q?")], clock);
    advance(6000);
    const item = doneCalls[0]?.results[0];
    expect(item?.selectedLabels).toEqual([]);
    expect(item?.customInput).toBeUndefined();
    expect(item?.unanswered).toBe(true);
    expect(item?.timedOut).toBeUndefined();
    component.dispose();
  });

  test("timeout with recommended auto-picks only the recommended option (BUG-01)", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount([twoOption("a", "Q?", 1)], clock);
    advance(6000);
    const item = doneCalls[0]?.results[0];
    expect(item?.selectedLabels).toEqual(["B"]);
    expect(item?.timedOut).toBe(true);
    component.dispose();
  });

  test("manual answers are never flagged timed out (BUG-01)", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount(
      [twoOption("a", "One", 0), twoOption("b", "Two", 1)],
      clock,
    );
    send(component, "enter");
    advance(6000);
    expect(doneCalls).toHaveLength(1);
    const [q1, q2] = doneCalls[0]!.results as [
      NonNullable<DialogResult["results"][number]>,
      NonNullable<DialogResult["results"][number]>,
    ];
    expect(q1.selectedLabels).toEqual(["A"]);
    expect(q1.timedOut).toBeUndefined();
    expect(q2.selectedLabels).toEqual(["B"]);
    expect(q2.timedOut).toBe(true);
    component.dispose();
  });

  test("deadline while the note editor is open does not hang, then completes (BUG-02)", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount([twoOption("a", "Q?", 0)], clock);
    send(component, "n");
    for (const ch of "abc") send(component, ch);
    advance(6000);
    expect(doneCalls).toHaveLength(0);
    send(component, "enter");
    advance(6000);
    expect(doneCalls).toHaveLength(1);
    const item = doneCalls[0]?.results[0];
    expect(item?.note).toBe("abc");
    component.dispose();
  });

  test("Esc in the editor after the deadline cancels the draft, does not auto-answer (BUG-03)", () => {
    const { clock, advance } = fakeClock();
    const { component, doneCalls } = mount([twoOption("a", "Q?", 1)], clock);
    send(component, "n");
    send(component, "a");
    advance(6000);
    send(component, "esc");
    expect(doneCalls).toHaveLength(0);
    advance(6000);
    expect(doneCalls).toHaveLength(1);
    const item = doneCalls[0]?.results[0];
    expect(item?.note).toBeUndefined();
    expect(item?.selectedLabels).toEqual(["B"]);
    expect(item?.timedOut).toBe(true);
    component.dispose();
  });
});

describe("dialog row and hint parity", () => {
  const renderOf = (questions: unknown[], width = 60) => {
    const component = componentFor(questions as never, {
      timeoutMs: 0,
      tui: { requestRender: () => {} } as never,
      theme: plainTheme,
      done: () => {},
    });
    return {
      rows: component.render(width).map((line) => line.trimEnd()),
      dispose: () => component.dispose(),
    };
  };

  const question = (multi: boolean) => ({
    id: "q1",
    question: "Q?",
    multi,
    options: [
      { label: "A", description: "Embedded, no server to operate at all" },
      { label: "B", description: "Needs a running server you operate" },
    ],
  });

  test("the cursor uses the heavy angle arrow", () => {
    const { rows, dispose } = renderOf([question(false)]);
    expect(rows.some((line) => line.startsWith(" \u276f \u25cb"))).toBe(true);
    expect(rows.join("\n")).not.toContain("\u25b6");
    dispose();
  });

  test("a description row is indented under its option and carries no marker", () => {
    const { rows, dispose } = renderOf([question(false)]);
    expect(rows.some((line) => /^ {5}Embedded, no server/.test(line))).toBe(true);
    expect(rows.join("\n")).not.toContain("\u21b3");
    dispose();
  });

  test("a narrow description wraps instead of clipping mid-word", () => {
    for (const width of [60, 32, 20]) {
      const { rows, dispose } = renderOf([question(false)], width);
      const described = rows.filter((line) => line.includes("\u21b3") || line.includes("server"));
      expect(described.length).toBeGreaterThan(0);
      for (const line of described) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
        expect(line).not.toContain("...");
      }
      dispose();
    }
  });

  test("space is hinted exactly when it is bound", () => {
    const multi = renderOf([question(true)]);
    expect(multi.rows.at(-2)).toContain("Space toggle");
    multi.dispose();
    const single = renderOf([question(false)]);
    expect(single.rows.at(-2) ?? "").not.toContain("Space");
    single.dispose();
  });

  test("a narrow rail drops segments instead of truncating mid-word", () => {
    const { rows, dispose } = renderOf([question(true)], 20);
    const rail = rows.at(-2) ?? "";
    expect(visibleWidth(rail)).toBeLessThanOrEqual(20);
    expect(rail).toContain("Esc cancel");
    expect(rail).not.toContain("\u00b7 E");
    expect(rail).not.toContain("↑↓");
    dispose();
  });
});
