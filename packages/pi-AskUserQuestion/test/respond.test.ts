import { describe, expect, test } from "bun:test";
import { buildSingleResponse, formatResultItem } from "../src/respond";
import type { ResultItem } from "../src/types";

function item(partial: Partial<ResultItem>): ResultItem {
  const { multi, ...rest } = partial;
  return {
    id: "q1",
    question: "Q?",
    options: [],
    selected: [],
    selectedLabels: [],
    ...rest,
    multi: multi ?? false,
  };
}

const canonical = {
  id: "q1",
  question: "Q?",
  options: [
    { label: "SQLite", value: "sqlite" },
    { label: "Postgres", value: "pg" },
  ],
  multi: false,
  recommended: 0,
};

function withOptions(partial: Partial<ResultItem>): ResultItem {
  return { ...item(partial), options: canonical.options };
}

describe("buildSingleResponse", () => {
  test("selected option", () => {
    expect(buildSingleResponse(item({ selectedLabels: ["Postgres"] }))).toBe(
      "User selected: Postgres",
    );
  });

  test("custom input is quoted, multiline indented", () => {
    const text = buildSingleResponse(item({ customInput: "do the other thing\ncarefully" }));
    expect(text).toBe("User provided custom input:   do the other thing\n  carefully");
  });

  test("note is appended", () => {
    const text = buildSingleResponse(item({ selectedLabels: ["SQLite"], note: "keep it free" }));
    expect(text).toBe("User selected: SQLite\nUser added note: keep it free");
  });

  test("timeout is flagged", () => {
    expect(buildSingleResponse(item({ selectedLabels: ["SQLite"], timedOut: true }))).toBe(
      "User selected: SQLite (auto-selected after timeout)",
    );
  });

  test("no selection is reported as cancelled", () => {
    expect(buildSingleResponse(item({}))).toBe("User cancelled the question");
  });
});

describe("formatResultItem", () => {
  test("shows display labels including the recommended badge", () => {
    const choice = withOptions({ selectedLabels: ["SQLite"] });
    expect(formatResultItem(choice, canonical)).toBe("q1: SQLite (Recommended)");
  });

  test("custom input keeps every line, indented, with notes", () => {
    expect(
      formatResultItem(item({ customInput: "line one\nline two", note: "keep going" }), canonical),
    ).toBe("q1 (custom):\n  line one\n  line two\n  (note) keep going");
  });

  test("notes are included on selected options", () => {
    expect(
      formatResultItem(withOptions({ selectedLabels: ["SQLite"], note: "free tier" }), canonical),
    ).toBe("q1: SQLite (Recommended)\n  (note) free tier");
  });

  test("skipped questions are reported as skipped, not cancelled", () => {
    expect(formatResultItem(item({ unanswered: true }), canonical)).toBe(
      "q1: (skipped, no answer)",
    );
    expect(formatResultItem(item({}), canonical)).toBe("q1: (cancelled)");
  });

  test("timeout suffix", () => {
    expect(
      formatResultItem(item({ selectedLabels: ["Postgres"], timedOut: true }), canonical),
    ).toBe("q1: Postgres (auto-selected after timeout)");
  });
});

describe("multi-select answers", () => {
  const offered = ["Alpha", "Beta", "Gamma"];
  const picked = (selected: string[]): ResultItem => ({
    id: "q1",
    question: "Pick several?",
    options: offered.map((label) => ({ label, value: label })),
    multi: true,
    selected,
    selectedLabels: selected,
  });

  test("a batch answer reports every selected label", () => {
    expect(formatResultItem(picked(["Alpha", "Beta", "Gamma"]))).toBe("q1: Alpha, Beta, Gamma");
  });

  test("a single-question answer reports every selected label", () => {
    expect(buildSingleResponse(picked(["Alpha", "Beta"]))).toBe("User selected: Alpha, Beta");
  });

  test("each label keeps its own display form", () => {
    const item = picked(["Beta", "Gamma"]);
    const canonical = {
      id: "q1",
      question: "Pick several?",
      multi: true,
      options: ["Alpha", "Beta", "Gamma"].map((label) => ({ label, value: label })),
      recommended: 1,
    };
    expect(formatResultItem(item, canonical)).toBe("q1: Beta (Recommended), Gamma");
  });

  test("one selection is unchanged", () => {
    expect(buildSingleResponse(picked(["Alpha"]))).toBe("User selected: Alpha");
    expect(formatResultItem(picked(["Alpha"]))).toBe("q1: Alpha");
  });
});
