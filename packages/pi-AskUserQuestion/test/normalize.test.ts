import { describe, expect, test } from "bun:test";
import {
  canonicalize,
  displayOptionLabels,
  isReservedLabel,
  sanitizeForDisplay,
} from "../src/normalize";
import { validateCanonical, validateRawParams } from "../src/validate";
import { createAskUserQuestionDefinition } from "../index";
import { textOf } from "./helpers";
import type { CanonicalAsk } from "../src/types";

describe("canonicalize", () => {
  test("folds the Claude Code shape (extra fields ignored)", () => {
    const ask = canonicalize({
      questions: [
        {
          id: "a",
          question: "Pick",
          header: "H",
          multiSelect: true,
          options: [{ label: "A" }, { label: "B" }],
        },
      ],
      timeoutSeconds: 30,
    });
    expect(ask.timeoutSeconds).toBe(30);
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
        { id: "x", question: "One", options: [{ label: "A" }] },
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

  test("drops malformed entries instead of crashing", () => {
    const ask = canonicalize({ questions: [{ question: "" }] });
    expect(ask.questions).toHaveLength(0);
    const flat = canonicalize({ questions: [{ options: [{ label: "x" }] }] });
    expect(flat.questions).toHaveLength(0);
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
        question: "Q",
        options: [
          { label: "A", value: "A" },
          { label: "B", value: "B" },
        ],
        multi: false,
        ...over,
      },
    ],
    timeoutSeconds: 0,
  });

  test("rejects reserved labels", () => {
    expect(isReservedLabel("Type custom instruction...")).toBe(true);
    const error = validateCanonical(
      two({
        options: [
          { label: "A", value: "A" },
          { label: "Type custom instruction...", value: "x" },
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
        questions: [two().questions[0]!, two().questions[0]!],
        timeoutSeconds: 0,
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
      "2 and 7",
    );
    expect(
      validateCanonical(
        two({
          options: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ label: `O${n}`, value: `o${n}` })),
        }),
      ),
    ).toBeUndefined();
    expect(
      validateCanonical(
        two({
          options: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ label: `O${n}`, value: `o${n}` })),
        }),
      ),
    ).toContain("2 and 7");
  });

  test("requires recommended on every question when a timeout is set", () => {
    const error = validateCanonical({ ...two(), timeoutSeconds: 5 });
    expect(error).toContain("recommended");
    expect(validateCanonical({ ...two({ recommended: 0 }), timeoutSeconds: 5 })).toBeUndefined();
  });
});

describe("validateRawParams", () => {
  const good = {
    questions: [
      {
        id: "a",
        question: "Q",
        options: [{ label: "A" }, { label: "B" }],
        recommended: 1,
      },
    ],
    timeoutSeconds: 10,
  };

  test("accepts a well-formed ask", () => {
    expect(validateRawParams(good)).toBeUndefined();
  });

  test("rejects invalid options before canonicalization can repair them", () => {
    const error = validateRawParams({
      questions: [{ question: "Q", options: [{ label: "" }, { label: "B" }] }],
    });
    expect(error).toContain("has no label");
  });

  test("rejects fractional and out-of-range recommended", () => {
    expect(
      validateRawParams({ ...good, questions: [{ ...good.questions[0]!, recommended: 1.5 }] }),
    ).toContain("recommended");
    expect(
      validateRawParams({ ...good, questions: [{ ...good.questions[0]!, recommended: 2 }] }),
    ).toContain("recommended");
  });

  test("rejects fractional, Infinity, and negative timeouts", () => {
    expect(validateRawParams({ ...good, timeoutSeconds: 0.5 })).toContain("whole number");
    expect(validateRawParams({ ...good, timeoutSeconds: Number.POSITIVE_INFINITY })).toContain(
      "whole number",
    );
    expect(validateRawParams({ ...good, timeoutSeconds: -1 })).toContain("between");
  });

  test("requires every question to have a recommended option when timed", () => {
    const ask = {
      questions: [good.questions[0]!, { ...good.questions[0]!, id: "b", recommended: undefined }],
      timeoutSeconds: 5,
    };
    expect(validateRawParams(ask)).toContain("recommended");
  });

  test("rejects non-boolean multi flags", () => {
    expect(
      validateRawParams({ ...good, questions: [{ ...good.questions[0]!, multi: "yes" }] }),
    ).toContain("multi");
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
    questions: [{ id: "a", question: "Q", options: labels.map((label) => ({ label })) }],
  });

  test("labels differing only by trailing whitespace are rejected", () => {
    expect(validateRawParams(rawWith(["Retry now", "Retry now  "]))).toBe(
      "Error: option labels must be unique within a question: Retry now",
    );
  });

  test("labels differing only by case are rejected", () => {
    expect(validateRawParams(rawWith(["Go", "go"]))).toContain("must be unique");
  });

  test("distinct labels pass", () => {
    expect(validateRawParams(rawWith(["SQLite", "Postgres"]))).toBeUndefined();
  });

  test("a canonical ask with duplicate labels is rejected", () => {
    const duplicated: CanonicalAsk = {
      timeoutSeconds: 0,
      questions: [
        {
          id: "a",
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
