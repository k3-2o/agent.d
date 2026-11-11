import { describe, expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { componentFor } from "../src/dialog";
import { executeWith, plainTheme, send, textOf } from "./helpers";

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
        header: "DB?",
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
      single({
        id: "a",
        header: "DB?",
        question: "DB?",
        options: [{ label: "SQLite" }, { label: "Postgres" }],
      }),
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
      single({
        id: "a",
        header: "DB?",
        question: "DB?",
        options: [{ label: "SQLite" }, { label: "Postgres" }],
      }),
      async (component) => {
        component.render(80);
        send(component, "esc");
      },
    );
    expect(res.details.cancelled).toBe(true);
    expect(textOf(res)).toContain("cancelled");
  });

  test("batched questions: review page shows answers, allows reselect, then submits", async () => {
    const res = await executeWith(
      {
        questions: [
          {
            id: "q1",
            header: "One",
            question: "First",
            options: [{ label: "One" }, { label: "Two" }],
          },
          {
            id: "q2",
            header: "Two",
            question: "Second",
            options: [{ label: "X" }, { label: "Y" }],
          },
        ],
      },
      async (component) => {
        component.render(80);
        send(component, "enter"); // answer q1, advances to q2
        send(component, "enter"); // answer q2, advances to review
        send(component, "left"); // back to q2 to reselect
        send(component, "down");
        send(component, "enter"); // re-answer q2, back to review
        send(component, "enter"); // submit
      },
    );
    expect(res.details.results).toHaveLength(2);
    expect(textOf(res)).toBe("User answers:\nq1: One\nq2: Y");
  });

  test("tab strip shows header tabs, a Submit tab, and answered checkmarks", async () => {
    let first: string[] = [];
    let afterAnswer: string[] = [];
    let onLast: string[] = [];
    const res = await executeWith(
      {
        questions: [
          {
            id: "q1",
            header: "Type of work",
            question: "First",
            options: [{ label: "One" }, { label: "Two" }],
          },
          {
            id: "q2",
            header: "Starting point",
            question: "Second",
            options: [{ label: "X" }, { label: "Y" }],
          },
          {
            id: "q3",
            header: "Timeline",
            question: "Third",
            options: [{ label: "M" }, { label: "N" }],
          },
        ],
      },
      async (component) => {
        first = component.render(80);
        send(component, "enter"); // answer q1, advances to q2
        afterAnswer = component.render(80);
        send(component, "enter"); // answer q2, advances to q3
        onLast = component.render(80); // on the last question
        send(component, "enter"); // review page
        send(component, "enter"); // submit
      },
    );
    const join = (lines: string[]) => lines.join("\n");
    expect(join(first)).toContain("Type of work");
    expect(join(first)).toContain("Starting point");
    expect(join(first)).toContain("Timeline");
    expect(join(first)).toContain("Submit");
    expect(join(afterAnswer)).toContain("Type of work\u2713");
    expect(join(onLast)).toContain("Starting point\u2713");
    expect(res.details.results).toHaveLength(3);
  });

  test("header tabs replace the muted header line instead of repeating it", async () => {
    let lines: string[] = [];
    await executeWith(
      {
        questions: [
          {
            id: "q1",
            header: "Type of work",
            question: "First",
            options: [{ label: "One" }, { label: "Two" }],
          },
          {
            id: "q2",
            header: "Starting point",
            question: "Second",
            options: [{ label: "X" }, { label: "Y" }],
          },
        ],
      },
      async (component) => {
        lines = component.render(80);
        send(component, "enter");
        send(component, "enter");
        send(component, "enter"); // review page: submit
      },
    );
    const joined = lines.join("\n");
    expect(joined).toContain("Type of work");
    expect(joined.split("Type of work")).toHaveLength(2); // tab only, no muted repeat
  });

  test("headerless batches degrade to a dim progress line instead of tabs", async () => {
    let before: string[] = [];
    let after: string[] = [];
    const res = await executeWith(
      {
        questions: [
          { id: "q1", question: "First", options: [{ label: "One" }, { label: "Two" }] },
          { id: "q2", question: "Second", options: [{ label: "X" }, { label: "Y" }] },
        ],
      },
      async (component) => {
        before = component.render(80);
        send(component, "enter"); // answer q1
        after = component.render(80);
        send(component, "enter"); // q2
        send(component, "enter"); // submit
      },
    );
    const join = (lines: string[]) => lines.join("\n");
    expect(join(before)).toContain("Field 1 of 2 \u00b7 0/2 completed");
    expect(join(before)).not.toContain("Submit");
    expect(join(after)).toContain("Field 2 of 2 \u00b7 1/2 completed");
    expect(res.isError).toBeUndefined();
    expect(res.details.results).toHaveLength(2);
  });

  test("single asks without a header are accepted (no tabs to name)", async () => {
    const res = await executeWith(
      {
        questions: [{ id: "q1", question: "Solo", options: [{ label: "One" }, { label: "Two" }] }],
      },
      async (component) => {
        component.render(80);
        send(component, "enter");
      },
    );
    expect(res.isError).toBeUndefined();
    expect(res.details.results[0]?.selectedLabels).toEqual(["One"]);
  });
});

describe("dialog row and hint parity", () => {
  test("inactive tabs render with the dim token, active with accent+bold", () => {
    const colors: Array<{ color: string; text: string }> = [];
    const recordingTheme = {
      fg: (color: string, text: string) => {
        colors.push({ color, text });
        return text;
      },
      bold: (text: string) => text,
      bg: (_color: string, text: string) => text,
    } as never;
    const component = componentFor(
      [
        {
          id: "q1",
          header: "First",
          question: "Q1?",
          multi: false,
          options: [
            { label: "A", value: "a" },
            { label: "B", value: "b" },
          ],
        },
        {
          id: "q2",
          header: "Second",
          question: "Q2?",
          multi: false,
          options: [
            { label: "X", value: "x" },
            { label: "Y", value: "y" },
          ],
        },
      ],
      {
        tui: { requestRender: () => {} } as never,
        theme: recordingTheme,
        done: () => {},
      },
    );
    const strip = component.render(80).find((line) => line.includes("First")) ?? "";
    component.dispose();
    expect(colors.filter((entry) => entry.text === "First")).toEqual([
      { color: "accent", text: "First" },
    ]);
    expect(colors.filter((entry) => entry.text === "Second")).toEqual([
      { color: "dim", text: "Second" },
    ]);
    expect(colors.filter((entry) => entry.text === "Submit")).toEqual([
      { color: "dim", text: "Submit" },
    ]);
    expect(strip).toContain("First");
  });

  const renderOf = (questions: unknown[], width = 60) => {
    const component = componentFor(questions as never, {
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
    header: "Q?",
    question: "Q?",
    multi,
    options: [
      { label: "A", description: "Embedded, no server to operate at all" },
      { label: "B", description: "Needs a running server you operate" },
    ],
  });

  test("the cursor uses the heavy angle arrow", () => {
    const { rows, dispose } = renderOf([question(false)]);
    expect(rows.some((line) => line.includes("\u276f") && line.includes("\u25cb"))).toBe(true);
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
    expect(multi.rows.at(-2)).toContain("space toggle");
    multi.dispose();
    const lone = renderOf([question(false)]);
    expect(lone.rows.at(-2) ?? "").not.toContain("space");
    lone.dispose();
  });

  test("a narrow rail drops segments instead of truncating mid-word", () => {
    const { rows, dispose } = renderOf([question(true)], 20);
    const rail = rows.at(-2) ?? "";
    expect(visibleWidth(rail)).toBeLessThanOrEqual(20);
    expect(rail).toContain("esc dismiss");
    expect(rail).not.toContain("...");
    dispose();
  });
});
