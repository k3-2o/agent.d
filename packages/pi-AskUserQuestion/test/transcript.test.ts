import { describe, expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createAskUserQuestionDefinition } from "../index";
import type { AskRendererState } from "../src/transcript";
import { plainTheme } from "./helpers";

const def = createAskUserQuestionDefinition();

function renderCount(component: { render(width: number): string[] }, needle: string): number {
  const lines = component.render(120);
  return lines.join("\n").split(needle).length - 1;
}

describe("renderResult regression: cancelled results", () => {
  test("cancelled result renders a single line", () => {
    const component = def.renderResult!(
      {
        content: [
          {
            type: "text",
            text: "User cancelled the question. Do not proceed with assumptions - wait for the user's next instruction.",
          },
        ],
        details: { results: [], cancelled: true },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    expect(renderCount(component, "\u2717 Cancelled")).toBe(1);
  });

  test("error result renders a single line", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: { results: [], error: "Error: at least one question with options is required" },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    expect(component.render(120).join("\n")).toContain("Error:");
  });

  test("missing details falls back to content text", () => {
    const component = def.renderResult!(
      { content: [{ type: "text", text: "Something went wrong" }], details: undefined as never },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    expect(component.render(120).join("\n")).toContain("Something went wrong");
  });
});

describe("renderResult: answered results are pure and well-formed", () => {
  test("picks show as a single answer line, not a re-rendered menu", () => {
    const component = def.renderResult!(
      {
        content: [{ type: "text", text: "User selected: Postgres" }],
        details: {
          results: [
            {
              id: "db",
              header: "Which database?",
              question: "Which database?",
              options: [
                { label: "SQLite", value: "sqlite" },
                { label: "Postgres", value: "pg" },
              ],
              multi: false,
              recommended: 0,
              selected: ["sqlite"],
              selectedLabels: ["SQLite"],
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    const dupCount = text.split("Which database?").length - 1;
    expect(dupCount).toBe(0);
    expect(renderCount(component, "\u25cb")).toBe(0);
    expect(text).toContain("\u2713 SQLite (Recommended)");
  });

  test("single-question result does not echo the header or question (BUG-24)", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "db",
              header: "Random question",
              question: "Which skill?",
              options: [{ label: "Play an instrument", value: "x" }],
              multi: false,
              recommended: 0,
              selected: ["x"],
              selectedLabels: ["Play an instrument"],
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).not.toContain("Random question");
    expect(text).not.toContain("Which skill?");
    expect(text.trim()).toBe("\u2713 Play an instrument (Recommended)");
  });

  test("multi-question results keep the header and question prefix", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "q1",
              header: "H1",
              question: "One?",
              options: [{ label: "A", value: "a" }],
              multi: false,
              selected: ["a"],
              selectedLabels: ["A"],
            },
            {
              id: "q2",
              header: "Two?",
              question: "Two?",
              options: [{ label: "B", value: "b" }],
              multi: false,
              selected: ["b"],
              selectedLabels: ["B"],
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).toContain("[H1] One? \u2192 \u2713 A");
    expect(text).toContain("Two? \u2192 \u2713 B");
  });

  test("custom input renders one line per question", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "a",
              header: "Ask?",
              question: "Ask?",
              options: [{ label: "A", value: "a" }],
              multi: false,
              selected: [],
              selectedLabels: [],
              customInput: "my answer",
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).toContain("\u2713 (custom) my answer");
    expect(text).not.toContain("Ask?");
  });

  test("multi-select joins picked labels", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "m",
              header: "Pick all?",
              question: "Pick all?",
              options: [
                { label: "A", value: "a" },
                { label: "B", value: "b" },
              ],
              multi: true,
              selected: ["a", "b"],
              selectedLabels: ["A", "B"],
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).toContain("\u2713 A, B");
    expect(text).not.toContain("Pick all?");
  });

  test("note is shown under the answer", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "n",
              header: "Ask?",
              question: "Ask?",
              options: [{ label: "A", value: "a" }],
              multi: false,
              selected: ["a"],
              selectedLabels: ["A"],
              note: "because reasons",
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).toContain("Note: because reasons");
  });

  test("no line exceeds the component width", () => {
    const component = def.renderResult!(
      {
        content: [],
        details: {
          results: [
            {
              id: "a",
              header: "A question",
              question: "A question".repeat(20),
              options: [{ label: "옵션 🚀 하나", value: "x" }],
              multi: false,
              selected: ["x"],
              selectedLabels: ["옵션 🚀 하나"],
            },
          ],
        },
      },
      { expanded: false, isPartial: false },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    for (const width of [80, 40]) {
      for (const line of component.render(width)) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }
  });
});

describe("renderCall stays pure", () => {
  test("renders question and options with empty markers and no result state", () => {
    const component = def.renderCall!(
      {
        questions: [
          {
            id: "a",
            header: "Pick?",
            question: "Pick?",
            options: [{ label: "A" }, { label: "B" }],
            recommended: 1,
          },
        ],
      },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(text).toContain("Pick?");
    expect(text).toContain("B (Recommended)");
    expect(renderCount(component, "\u25cb")).toBe(2);
  });

  describe("two-phase answered-in-place render (BUG-25)", () => {
    const answeredResult = {
      content: [],
      details: {
        results: [
          {
            id: "a",
            header: "Pick?",
            question: "Pick?",
            options: [
              { label: "A", value: "A" },
              { label: "B", value: "B" },
            ],
            multi: false,
            recommended: 0,
            selected: ["B"],
            selectedLabels: ["B"],
          },
        ],
      },
    };
    const contextFor = (state: AskRendererState, invalidate: () => void = () => {}) =>
      ({ state, invalidate }) as never;

    test("renderResult shows the answer line on first arrival, then nothing once the menu paints it", async () => {
      let invalidations = 0;
      const state: AskRendererState = {};
      const context = contextFor(state, () => {
        invalidations += 1;
      });

      const first = def.renderResult!(
        answeredResult,
        { expanded: false, isPartial: false },
        plainTheme as never,
        context,
      ) as { render(width: number): string[] };
      expect(first.render(120).join("\n")).toContain("\u2713 B");
      expect(state.stashed).toBe(answeredResult.details);
      expect(state.permanent).toBeUndefined();

      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(invalidations).toBe(1);

      state.permanent = true;
      const second = def.renderResult!(
        answeredResult,
        { expanded: false, isPartial: false },
        plainTheme as never,
        context,
      ) as { render(width: number): string[] };
      expect(second.render(120).join("\n")).toBe("");
      expect(invalidations).toBe(1);
    });

    test("keeps the answer line while the permanent menu is not painted (export/harness)", () => {
      const state: AskRendererState = {};
      const context = contextFor(state);
      const first = def.renderResult!(
        answeredResult,
        { expanded: false, isPartial: false },
        plainTheme as never,
        context,
      ) as { render(width: number): string[] };
      expect(first.render(120).join("\n")).toContain("\u2713 B");

      const second = def.renderResult!(
        answeredResult,
        { expanded: true, isPartial: false },
        plainTheme as never,
        context,
      ) as { render(width: number): string[] };
      expect(second.render(120).join("\n")).toContain("\u2713 B");
    });

    test("renderCall paints the picked option in place once stashed", () => {
      const state: AskRendererState = {
        stashed: answeredResult.details,
        permanent: true,
      };
      const component = def.renderCall!(
        {
          questions: [
            {
              id: "a",
              header: "Pick?",
              question: "Pick?",
              options: [{ label: "A" }, { label: "B" }],
              recommended: 0,
            },
          ],
        },
        plainTheme as never,
        { state } as never,
      ) as { render(width: number): string[] };
      const text = component.render(120).join("\n");
      expect(renderCount(component, "\u25c9")).toBe(1);
      expect(renderCount(component, "\u25cb")).toBe(1);
      expect(text).toContain("\u25c9 B");
      expect(text).not.toContain("\u2713");
    });

    test("permanent render shows custom answers and notes", () => {
      const state: AskRendererState = {
        stashed: {
          results: [
            {
              id: "a",
              header: "Pick?",
              question: "Pick?",
              options: [{ label: "A", value: "A" }],
              multi: false,
              selected: [],
              selectedLabels: [],
              customInput: "my answer",
              note: "because reasons",
            },
          ],
        },
        permanent: true,
      };
      const component = def.renderCall!(
        {
          questions: [{ id: "a", header: "Pick?", question: "Pick?", options: [{ label: "A" }] }],
        },
        plainTheme as never,
        { state } as never,
      ) as { render(width: number): string[] };
      const text = component.render(120).join("\n");
      expect(text).toContain("\u270e my answer");
      expect(text).toContain("Note: because reasons");
    });

    test("notes render next to their question, not at the block bottom", () => {
      const state: AskRendererState = {
        stashed: {
          results: [
            {
              id: "q1",
              header: "First?",
              question: "First?",
              options: [
                { label: "A", value: "A" },
                { label: "B", value: "B" },
              ],
              multi: false,
              selected: ["B"],
              selectedLabels: ["B"],
              note: "q1 note",
              noteRowKey: "option:0",
            },
            {
              id: "q2",
              header: "Second?",
              question: "Second?",
              options: [{ label: "C", value: "C" }],
              multi: false,
              selected: ["C"],
              selectedLabels: ["C"],
            },
          ],
        },
        permanent: true,
      };
      const component = def.renderCall!(
        {
          questions: [
            {
              id: "q1",
              header: "First?",
              question: "First?",
              options: [{ label: "A" }, { label: "B" }],
            },
            { id: "q2", header: "Second?", question: "Second?", options: [{ label: "C" }] },
          ],
        },
        plainTheme as never,
        { state } as never,
      ) as { render(width: number): string[] };
      const text = component.render(120).join("\n");
      const rowA = text.indexOf("\u25cb A");
      const note = text.indexOf("Note: q1 note");
      const rowB = text.indexOf("\u25c9 B");
      expect(rowA).toBeGreaterThanOrEqual(0);
      expect(rowB).toBeGreaterThanOrEqual(0);
      expect(note).toBeGreaterThan(rowA);
      expect(note).toBeLessThan(rowB);
      expect(text.split("Note: q1 note").length - 1).toBe(1);
    });

    test("note on the picked last row stays on that row, not the block bottom", () => {
      const state: AskRendererState = {
        stashed: {
          results: [
            {
              id: "q1",
              header: "Which?",
              question: "Which?",
              options: [
                { label: "A", value: "A" },
                { label: "B", value: "B" },
                { label: "C", value: "C" },
              ],
              multi: false,
              selected: ["C"],
              selectedLabels: ["C"],
              note: "the note",
              noteRowKey: "option:2",
            },
          ],
        },
        permanent: true,
      };
      const component = def.renderCall!(
        {
          questions: [
            {
              id: "q1",
              header: "Which?",
              question: "Which?",
              options: [{ label: "A" }, { label: "B" }, { label: "C" }],
            },
          ],
        },
        plainTheme as never,
        { state } as never,
      ) as { render(width: number): string[] };
      const text = component.render(120).join("\n");
      const note = text.indexOf("Note: the note");
      const rowC = text.indexOf("\u25c9 C");
      expect(rowC).toBeGreaterThanOrEqual(0);
      expect(note).toBeGreaterThan(rowC);
      const tail = text.slice(rowC);
      expect(tail.split("\n").filter((line) => line.trim() !== "").length).toBe(2);
    });

    test("permanent render shows a cancelled footnote and no marks", () => {
      const state: AskRendererState = {
        stashed: { results: [], cancelled: true },
        permanent: true,
      };
      const component = def.renderCall!(
        {
          questions: [{ id: "a", header: "Pick?", question: "Pick?", options: [{ label: "A" }] }],
        },
        plainTheme as never,
        { state } as never,
      ) as { render(width: number): string[] };
      const text = component.render(120).join("\n");
      expect(text).toContain("\u2717 Cancelled");
      expect(renderCount(component, "\u25cb")).toBe(1);
    });

    test("renderCall without stashed state draws the unanswered menu", () => {
      const component = def.renderCall!(
        {
          questions: [
            {
              id: "a",
              header: "Pick?",
              question: "Pick?",
              options: [{ label: "A" }, { label: "B" }],
            },
          ],
        },
        plainTheme as never,
        { state: {} } as never,
      ) as { render(width: number): string[] };
      expect(renderCount(component, "\u25c9")).toBe(0);
      expect(renderCount(component, "\u25cb")).toBe(2);
    });
  });

  test("recommended option shows exactly one badge (BUG-23)", () => {
    const component = def.renderCall!(
      {
        questions: [
          {
            id: "a",
            header: "Pick?",
            question: "Pick?",
            options: [{ label: "A" }, { label: "B" }],
            recommended: 1,
          },
        ],
      },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(renderCount(component, "(Recommended)")).toBe(1);
    expect(text).toContain("B (Recommended)");
    expect(text).not.toContain("(Recommended) (Recommended)");
  });

  test("spoofed label ending in the suffix is never double-badged", () => {
    const component = def.renderCall!(
      {
        questions: [
          {
            id: "a",
            header: "Pick?",
            question: "Pick?",
            options: [{ label: "Foo (Recommended)" }, { label: "Bar" }],
            recommended: 0,
          },
        ],
      },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const text = component.render(120).join("\n");
    expect(renderCount(component, "(Recommended)")).toBe(1);
    expect(text).not.toContain("(Recommended) (Recommended)");
  });
});

describe("option descriptions", () => {
  const described = {
    questions: [
      {
        id: "q1",
        header: "Which DB?",
        question: "Which DB?",
        options: [
          { label: "SQLite", description: "Embedded, no server" },
          { label: "Postgres", description: "Needs a running server" },
          { label: "Files" },
        ],
      },
    ],
  };

  const rows = (width = 60) =>
    (
      def.renderCall!(described, plainTheme as never, {} as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  test("each description renders under its own option", () => {
    expect(rows()).toEqual([
      "AskUserQuestion",
      "\u2500\u2500 [Which DB?] \u00b7 options:3 " + "\u2500".repeat(60 - 27),
      "Which DB?",
      "  \u25cb SQLite",
      "    \u21b3 Embedded, no server",
      "  \u25cb Postgres",
      "    \u21b3 Needs a running server",
      "  \u25cb Files",
    ]);
  });

  test("a whitespace-only description adds no row", () => {
    const blank = {
      questions: [
        {
          id: "q1",
          header: "Q?",
          question: "Q?",
          options: [{ label: "A", description: "   " }, { label: "B" }],
        },
      ],
    };
    const lines = (
      def.renderCall!(blank, plainTheme as never, {} as never) as { render(w: number): string[] }
    )
      .render(60)
      .map((line) => line.trimEnd());
    expect(lines.filter((line) => line.includes("\u21b3"))).toEqual([]);
  });
});

describe("description row budget", () => {
  const withLongDescription = (description: string) => {
    const component = def.renderCall!(
      {
        questions: [
          { id: "q1", header: "Q?", question: "Q?", options: [{ label: "A", description }] },
        ],
      },
      plainTheme as never,
      {} as never,
    ) as { render(width: number): string[] };
    return component
      .render(40)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith("    \u21b3 ") || /^ {6}\S/.test(line));
  };

  test("a description that needs 3 rows is capped at 2", () => {
    const rows = withLongDescription(
      "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron",
    );
    expect(rows).toHaveLength(2);
  });

  test("the capped row ends with an ellipsis", () => {
    expect(
      withLongDescription(
        "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron",
      ).at(-1),
    ).toContain("\u2026");
  });

  test("a description that fits emits no ellipsis", () => {
    expect(withLongDescription("short one")).toEqual(["    \u21b3 short one"]);
  });
});

describe("question divider bars", () => {
  const rowsOf = (args: unknown, width = 60) =>
    (
      def.renderCall!(args as never, plainTheme as never, {} as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  const question = (id: string, header: string | undefined, options: number, multi = false) => ({
    id,
    ...(header ? { header } : {}),
    question: `Q ${id}?`,
    multi,
    options: Array.from({ length: options }, (_, index) => ({ label: `${id}${index}` })),
  });

  const barCount = (lines: string[]) => lines.filter((line) => line.includes("\u2500")).length;

  test("two questions draw one labelled bar each", () => {
    const lines = rowsOf({ questions: [question("q1", "mood", 4), question("q2", "focus", 4)] });
    const bars = lines.filter((line) => line.startsWith("\u2500\u2500 ["));
    expect(bars).toEqual([
      `\u2500\u2500 [mood] \u00b7 options:4 ${"\u2500".repeat(60 - 4 - 18)}`,
      `\u2500\u2500 [focus] \u00b7 options:4 ${"\u2500".repeat(60 - 4 - 19)}`,
    ]);
    expect(barCount(lines)).toBe(2);
  });

  test("a question without a header labels the bar with its id", () => {
    const lines = rowsOf({
      questions: [question("q1", undefined, 2), question("q2", undefined, 2)],
    });
    expect(lines[1]).toContain("[q1]");
  });

  test("multi-select is disclosed in the label", () => {
    const lines = rowsOf({
      questions: [question("q1", "mood", 3), question("q2", "focus", 3, true)],
    });
    expect(lines[lines.findIndex((line) => line.includes("[focus]"))]).toContain(
      "[focus] \u00b7 options:3 \u00b7 multi",
    );
  });

  test("two questions sharing a header fall back to their ids", () => {
    const lines = rowsOf({ questions: [question("q1", "mood", 2), question("q2", "mood", 2)] });
    expect(lines[1]).toContain("[q1]");
    expect(lines[lines.findIndex((line) => line.includes("[q2]"))]).toContain("[q2]");
  });

  test("the bar truncates its label rather than overflowing", () => {
    const lines = rowsOf(
      { questions: [question("q1", "mood", 4), question("q2", "focus", 4)] },
      22,
    );
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(22);
    expect(lines.find((line) => line.startsWith("\u2500\u2500 ["))).toContain("\u2026");
  });

  test("below the threshold the label moves onto its own line", () => {
    const lines = rowsOf(
      { questions: [question("q1", "mood", 2), question("q2", "focus", 2, true)] },
      11,
    );
    const ruleIndex = lines.findIndex((line) => line === "\u2500".repeat(11));
    expect(ruleIndex).toBeGreaterThan(0);
    expect(lines[ruleIndex + 1] ?? "").toContain("[mood]");
    expect(lines.join("\n")).toContain("multi");
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(11);
  });

  test("the title line carries question count without brackets", () => {
    const lines = rowsOf({
      questions: [question("q1", "mood", 2), question("q2", "focus", 2)],
    });
    expect(lines[0]).toBe("AskUserQuestion 2 questions");
  });
});

describe("question line scope", () => {
  const rowsOf = (args: unknown, width = 60) =>
    (
      def.renderCall!(args as never, plainTheme as never, {} as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  const twoQuestions = {
    questions: [
      { id: "q1", header: "mood", question: "How are you?", options: [{ label: "A" }] },
      {
        id: "q2",
        header: "focus",
        question: "What next?",
        multi: true,
        options: [{ label: "B" }],
      },
    ],
  };

  test("a batched question line repeats neither the header nor the multi flag", () => {
    const lines = rowsOf(twoQuestions);
    expect(lines).toContain("How are you?");
    expect(lines).toContain("What next?");
    expect(lines.filter((line) => line.includes("[mood]"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("(multi)"))).toHaveLength(0);
    expect(lines.find((line) => line.startsWith("\u2500\u2500 [focus]"))).toContain("multi");
  });

  test("a lone question carries its header on the bar instead of inline", () => {
    const lines = rowsOf({ questions: [twoQuestions.questions[0] ?? {}] });
    expect(lines.filter((line) => line.includes("[mood]"))).toHaveLength(1);
    expect(lines.some((line) => line.startsWith("\u2500\u2500 [mood]"))).toBe(true);
    expect(lines).not.toContain("[mood] How are you?");
  });
});

describe("note rows", () => {
  const answeredRows = (
    item: Record<string, unknown>,
    options: { label: string; description?: string }[],
    width = 60,
  ) => {
    const args = { questions: [{ id: "q1", header: "Q?", question: "Q?", options }] };
    const state: AskRendererState = {
      stashed: {
        results: [
          {
            id: "q1",
            header: "Q?",
            question: "Q?",
            options,
            multi: false,
            selected: ["A"],
            selectedLabels: ["A"],
            ...item,
          },
        ],
      },
      permanent: true,
    };
    return (
      def.renderCall!(args as never, plainTheme as never, { state } as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());
  };

  test("a note sits below its option's description", () => {
    const rows = answeredRows({ note: "keep it free", noteRowKey: "option:0" }, [
      { label: "A", description: "Embedded here" },
      { label: "B" },
    ]);
    expect(rows).toEqual([
      "AskUserQuestion",
      "\u2500\u2500 [Q?] \u00b7 options:2 " + "\u2500".repeat(60 - 20),
      "Q?",
      "  \u25c9 A",
      "    \u21b3 Embedded here",
      "    Note: keep it free",
      "  \u25cb B",
    ]);
  });

  test("a multi-line note keeps a block indent on continuation", () => {
    const rows = answeredRows({ note: "line one\nline two", noteRowKey: "option:0" }, [
      { label: "A" },
    ]);
    expect(rows).toContain("    Note: line one");
    expect(rows).toContain("    line two");
  });

  test("a long note never overflows its width", () => {
    for (const width of [60, 24, 20, 12]) {
      const rows = answeredRows(
        {
          note: "a rather long note that must wrap across several rows to fit",
          noteRowKey: "option:0",
        },
        [{ label: "A" }],
        width,
      );
      for (const line of rows) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  test("a note on the custom row follows the custom answer", () => {
    const rows = answeredRows(
      {
        selected: [],
        selectedLabels: [],
        customInput: "docker",
        note: "via compose",
        noteRowKey: "other",
      },
      [{ label: "A" }],
    );
    expect(rows.indexOf("  \u270e docker") + 1).toBe(rows.indexOf("    Note: via compose"));
  });
});

describe("render paths", () => {
  const moodOptions = [{ label: "A", description: "first" }, { label: "B" }];
  const focusOptions = [{ label: "C", description: "third" }];
  const twoQuestions = {
    questions: [
      { id: "q1", header: "mood", question: "How are you?", options: moodOptions },
      { id: "q2", header: "focus", question: "What next?", options: focusOptions },
    ],
  };
  const answered = {
    results: [
      {
        id: "q1",
        header: "How are you?",
        question: "How are you?",
        options: moodOptions,
        multi: false,
        selected: ["A"],
        selectedLabels: ["A"],
      },
      {
        id: "q2",
        header: "What next?",
        question: "What next?",
        options: focusOptions,
        multi: false,
        selected: ["C"],
        selectedLabels: ["C"],
      },
    ],
  };

  const callRows = (state?: AskRendererState, args: unknown = twoQuestions, width = 60) =>
    (
      def.renderCall!(args as never, plainTheme as never, { state } as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  test("no path emits a closed container", () => {
    const pending = callRows().join("\n");
    const painted = callRows({ stashed: answered, permanent: true }).join("\n");
    for (const block of [pending, painted]) {
      expect(block).not.toContain("\u256d");
      expect(block).not.toContain("\u256e");
      expect(block).not.toContain("\u2570");
      expect(block).not.toContain("\u256f");
      expect(block).not.toContain("\u2502");
    }
  });

  test("both forms keep the same bars and options", () => {
    const bars = (rows: string[]) =>
      rows.filter((line) => line.startsWith("\u2500\u2500 [")).length;
    const options = (rows: string[]) => rows.filter((line) => /^ {2}([^\u2500])/.test(line)).length;
    const pending = callRows();
    const painted = callRows({ stashed: answered, permanent: true });
    expect(bars(pending)).toBe(2);
    expect(bars(painted)).toBe(2);
    expect(options(pending)).toBe(options(painted));
  });

  test("the answered paint is idempotent across re-renders", () => {
    const state: AskRendererState = { stashed: answered, permanent: true };
    const first = callRows(state).join("\n");
    expect(callRows(state).join("\n")).toBe(first);
    expect(callRows(state).join("\n")).toBe(first);
    expect(state.permanent).toBe(true);
  });

  test("partially streamed args degrade without throwing", () => {
    const rows = callRows(undefined, { questions: [] });
    expect(rows[0]).toBe("AskUserQuestion");
    expect(rows[1]).toBe("  (no question details)");
    expect(callRows(undefined, {})).toEqual(rows);
  });

  test("a foreign stashed result marks nothing", () => {
    const other = {
      results: [
        {
          id: "zz",
          header: "Unrelated?",
          question: "Unrelated?",
          options: [{ label: "A" }, { label: "C" }],
          multi: false,
          selected: ["A", "C"],
          selectedLabels: ["A", "C"],
        },
      ],
    };
    const rows = callRows({ stashed: other, permanent: true });
    expect(rows.join("\n")).not.toContain("\u25c9");
  });

  test("renderResult contributes nothing once painted", () => {
    const state: AskRendererState = { stashed: answered, permanent: true };
    const component = def.renderResult!(
      { content: [{ type: "text", text: "x" }], details: answered } as never,
      { expanded: false, isPartial: false } as never,
      plainTheme as never,
      { state } as never,
    ) as { render(w: number): string[] };
    expect(component.render(60)).toEqual([]);
  });

  test("a missing invalidate leaves the answer rows visible", () => {
    const state: AskRendererState = {};
    const component = def.renderResult!(
      { content: [{ type: "text", text: "x" }], details: answered } as never,
      { expanded: false, isPartial: false } as never,
      plainTheme as never,
      { state } as never,
    ) as { render(w: number): string[] };
    expect(component.render(60).join("\n")).toContain("A");
    expect(state.stashed).toBe(answered);
  });
});

describe("spec scenarios re-probed against reality", () => {
  const rowsOf = (args: unknown, width = 60) =>
    (
      def.renderCall!(args as never, plainTheme as never, {} as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  const bar = (id: string, index: number) => ({
    id,
    header: `h${index}`,
    question: `Question ${index}?`,
    options: [{ label: `${index}a` }, { label: `${index}b` }],
  });

  test("five questions draw five bars", () => {
    const rows = rowsOf({ questions: [1, 2, 3, 4, 5].map((n) => bar(`q${n}`, n)) });
    expect(rows.filter((line) => line.startsWith("\u2500\u2500 ["))).toHaveLength(5);
    expect(rows.filter((line) => /^ {2}\u25cb/.test(line))).toHaveLength(10);
  });

  test("a question with no options is dropped before rendering", () => {
    const rows = rowsOf({
      questions: [bar("q1", 1), { id: "q2", header: "h2", question: "Empty?", options: [] }],
    });
    expect(rows.join("\n")).not.toContain("Empty?");
    expect(rows.filter((line) => line.startsWith("\u2500\u2500 "))).toHaveLength(1);
    expect(rows[1]).toContain("options:2");
    expect(rows).toContain("Question 1?");
  });

  test("a long question wraps instead of truncating", () => {
    const rows = rowsOf({
      questions: [
        { id: "q1", question: `Start ${"word ".repeat(60)}End`, options: [{ label: "A" }] },
      ],
    });
    expect(rows.some((line) => line.includes("End"))).toBe(true);
    expect(rows.some((line) => line.endsWith("\u2026"))).toBe(false);
  });

  test("expanded and collapsed result renders are identical", () => {
    const details = {
      results: [
        {
          id: "q1",
          header: "Q?",
          question: "Q?",
          options: [{ label: "A", value: "A" }],
          multi: false,
          selected: ["A"],
          selectedLabels: ["A"],
        },
      ],
    };
    const render = (expanded: boolean) =>
      (
        def.renderResult!(
          { content: [{ type: "text", text: "x" }], details } as never,
          { expanded, isPartial: false } as never,
          plainTheme as never,
          { state: {} } as never,
        ) as { render(w: number): string[] }
      )
        .render(60)
        .join("\n");
    expect(render(true)).toBe(render(false));
  });
});

describe("single question uses the same design", () => {
  const rowsOf = (args: unknown, width = 60) =>
    (
      def.renderCall!(args as never, plainTheme as never, {} as never) as {
        render(w: number): string[];
      }
    )
      .render(width)
      .map((line) => line.trimEnd());

  test("a lone question is opened by a bar and does not repeat its header inline", () => {
    const rows = rowsOf({
      questions: [
        {
          id: "q1",
          header: "mood",
          question: "How are you feeling?",
          options: [{ label: "A", description: "first" }, { label: "B" }],
        },
      ],
    });
    expect(rows).toEqual([
      "AskUserQuestion",
      "\u2500\u2500 [mood] \u00b7 options:2 " + "\u2500".repeat(60 - 4 - 18),
      "How are you feeling?",
      "  \u25cb A",
      "    \u21b3 first",
      "  \u25cb B",
    ]);
  });

  test("a lone question without a header labels the bar with its meta only", () => {
    const rows = rowsOf({
      questions: [
        {
          id: "q1",
          header: "Pick one?",
          question: "Pick one?",
          options: [{ label: "A" }, { label: "B" }],
        },
      ],
    });
    expect(rows[1]).toContain("options:2");
    expect(rows[1]).not.toContain("[q1]");
    expect(rows[2]).toBe("Pick one?");
  });

  test("a lone multi question discloses multi on the bar", () => {
    const rows = rowsOf({
      questions: [
        { id: "q1", header: "scope", question: "Which?", multi: true, options: [{ label: "A" }] },
      ],
    });
    expect(rows[1]).toContain("[scope] \u00b7 options:1 \u00b7 multi");
    expect(rows[2]).toBe("Which?");
  });
});
