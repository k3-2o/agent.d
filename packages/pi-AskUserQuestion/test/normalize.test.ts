import { describe, expect, test } from "bun:test";
import {
  canonicalize,
  displayOptionLabels,
  isReservedLabel,
  OTHER_LABEL,
  sanitizeForDisplay,
} from "../src/normalize";
import { validateCanonical } from "../src/validate";
import { createAskUserQuestionDefinition } from "../index";
import { textOf } from "./helpers";
import type { CanonicalAsk, CanonicalQuestion } from "../src/types";

describe("canonicalize", () => {
  test("folds the Claude Code shape (extra fields ignored)", () => {
    const ask = canonicalize({
      questions: [
        {
          id: "a",
          question: "Pick",
          header: "H",
          multi: true,
          options: [{ label: "A" }, { label: "B" }],
        },
      ],
    });
    expect(ask.questions[0]?.header).toBe("H");
    expect(ask.questions[0]?.multi).toBe(true);
  });

  test("option value always equals its label", () => {
    const ask = canonicalize({
      questions: [{ question: "Q", options: [{ label: "A" }] }],
    });
    expect(ask.questions[0]?.options[0]?.value).toBe("A");
  });

  test("batches into one canonical questions array", () => {
    const ask = canonicalize({
      questions: [
        { id: "x", header: "One", question: "One", options: [{ label: "A" }] },
        { question: "Two", options: [{ label: "B" }] },
      ],
    });
    expect(ask.questions.map((q) => q.id)).toEqual(["x", "q2"]);
  });

  test("strips degenerate carriage returns", () => {
    const ask = canonicalize({
      questions: [{ question: "Line\r\nbreak", options: [{ label: "A\r", description: "D\r" }] }],
    });
    expect(ask.questions[0]?.question).toBe("Line\nbreak");
    expect(ask.questions[0]?.options[0]?.label).toBe("A");
    expect(ask.questions[0]?.options[0]?.description).toBe("D");
  });

  test("malformed entries throw with a corrective message", () => {
    expect(() => canonicalize({ questions: [{ question: "" }] })).toThrow(/question text/);
    expect(() => canonicalize({ questions: [{ options: [{ label: "x" }] }] })).toThrow(
      /question text/,
    );
  });
});

describe("displayOptionLabels", () => {
  const options = [
    { label: "A", value: "A" },
    { label: "B", value: "B" },
  ];

  test("badges the recommended index only", () => {
    expect(displayOptionLabels(options, 1)).toEqual(["A", "B (Recommended)"]);
  });

  test("does not double-badge an already-suffixed label", () => {
    const colliding = [
      { label: "Retry", value: "Retry" },
      { label: "Retry (Recommended)", value: "Retry (Recommended)" },
    ];
    expect(displayOptionLabels(colliding, 0)).toEqual([
      "Retry (Recommended)",
      "Retry (Recommended) (2)",
    ]);
  });
});

describe("validateCanonical", () => {
  const two = (over: Record<string, unknown> = {}) => ({
    questions: [
      {
        id: "a",
        header: "First",
        question: "Q",
        options: [
          { label: "A", value: "A" },
          { label: "B", value: "B" },
        ],
        multi: false,
        ...over,
      },
    ],
  });

  test("rejects reserved labels", () => {
    expect(isReservedLabel(OTHER_LABEL)).toBe(true);
    const error = validateCanonical(
      two({
        options: [
          { label: "A", value: "A" },
          { label: OTHER_LABEL, value: "x" },
        ],
      }),
    );
    expect(error).toContain("reserved");
  });

  test("rejects labels ending with the recommended suffix", () => {
    const error = validateCanonical(
      two({
        options: [
          { label: "A (Recommended)", value: "A" },
          { label: "B", value: "B" },
        ],
      }),
    );
    expect(error).toContain("Recommended");
  });

  test("accepts a well-formed ask and rejects duplicates case-insensitively", () => {
    expect(validateCanonical(two())).toBeUndefined();
    expect(
      validateCanonical({
        questions: [two().questions[0]!, { ...two().questions[0]!, id: "b", header: "First" }],
      }),
    ).toContain("unique");
    expect(
      validateCanonical(
        two({
          options: [
            { label: "A", value: "A" },
            { label: "a", value: "b" },
          ],
        }),
      ),
    ).toContain("unique");
  });

  test("rejects out-of-range recommended", () => {
    const error = validateCanonical(two({ recommended: 3 }));
    expect(error).toContain("recommended");
  });

  test("rejects too few or too many options", () => {
    expect(validateCanonical(two({ options: [{ label: "Only", value: "o" }] }))).toContain(
      "2 and 5",
    );
    expect(
      validateCanonical(
        two({
          options: [1, 2, 3, 4, 5].map((n) => ({ label: `O${n}`, value: `o${n}` })),
        }),
      ),
    ).toBeUndefined();
    expect(
      validateCanonical(
        two({
          options: [1, 2, 3, 4, 5, 6].map((n) => ({ label: `O${n}`, value: `o${n}` })),
        }),
      ),
    ).toContain("2 and 5");
  });
});

describe("canonicalize", () => {
  const good = {
    questions: [
      {
        id: "a",
        header: "First",
        question: "Q",
        options: [{ label: "A" }, { label: "B" }],
        recommended: 1,
      },
    ],
  };

  test("accepts a well-formed ask", () => {
    expect(canonicalize(good).questions).toHaveLength(1);
  });

  test("rejects empty-question asks", () => {
    expect(() => canonicalize({ questions: [] })).toThrow(/at least one question/);
  });

  test("rejects options without labels", () => {
    expect(() =>
      canonicalize({ questions: [{ question: "Q", options: [{ label: "" }, { label: "B" }] }] }),
    ).toThrow(/label/);
  });

  test("non-integer recommended is dropped", () => {
    const ask = canonicalize({
      questions: [{ question: "Q", options: [{ label: "A" }, { label: "B" }], recommended: 1.5 }],
    });
    expect(ask.questions[0]?.recommended).toBeUndefined();
  });

  test("non-boolean multi flags are dropped", () => {
    const ask = canonicalize({
      questions: [{ question: "Q", options: [{ label: "A" }, { label: "B" }], multi: "yes" }],
    });
    expect(ask.questions[0]?.multi).toBe(false);
  });
});

describe("sanitizeForDisplay", () => {
  test("strips OSC, CSI, SGR and C0 controls but keeps text and newlines", () => {
    const input = "A\u001b]0;TITLE\u0007B\u001b[31mC\u001b[1mD\rE\nF\tG\u0000H";
    expect(sanitizeForDisplay(input)).toBe("ABCDE\nF\tGH");
  });

  test("strips OSC terminated by ST (ESC backslash)", () => {
    expect(sanitizeForDisplay("x\u001b]0;PWNED\u001b\\y")).toBe("xy");
  });

  test("keeps lone text unchanged", () => {
    expect(sanitizeForDisplay("plain  text")).toBe("plain  text");
  });
});

describe("option uniqueness gate", () => {
  const rawWith = (labels: string[]) => ({
    questions: [
      { id: "a", header: "Q", question: "Q", options: labels.map((label) => ({ label })) },
    ],
  });

  const canonicalOf = (labels: string[]) =>
    canonicalize(rawWith(labels)).questions[0] as CanonicalQuestion;

  test("labels differing only by trailing whitespace are rejected", () => {
    const ask = { questions: [canonicalOf(["Retry now", "Retry now  "])] };
    expect(validateCanonical(ask)).toBe(
      "Error: option labels must be unique within a question: Retry now",
    );
  });

  test("labels differing only by case are rejected", () => {
    expect(validateCanonical({ questions: [canonicalOf(["Go", "go"])] })).toContain(
      "must be unique",
    );
  });

  test("distinct labels pass", () => {
    expect(validateCanonical({ questions: [canonicalOf(["SQLite", "Postgres"])] })).toBeUndefined();
  });

  test("a canonical ask with duplicate labels is rejected", () => {
    const duplicated: CanonicalAsk = {
      questions: [
        {
          id: "a",
          header: "Q",
          question: "Q",
          multi: false,
          options: [
            { label: "Same", value: "Same" },
            { label: "Same", value: "Same" },
          ],
        },
      ],
    };
    expect(validateCanonical(duplicated)).toContain("must be unique");
  });

  test("the tool refuses a colliding ask before opening the dialog", async () => {
    const result = await createAskUserQuestionDefinition().execute!(
      "call-1",
      rawWith(["Retry now", "Retry now  "]) as never,
      new AbortController().signal,
      undefined,
      {} as never,
    );
    expect(textOf(result)).toContain("must be unique");
  });
});
