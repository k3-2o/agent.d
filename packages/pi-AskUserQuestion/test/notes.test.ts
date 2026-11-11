import { describe, expect, test } from "bun:test";
import { executeWith, send, textOf, type DialogComponent } from "./helpers";

const option = (label: string) => ({ label });

const twoOption = (over: Record<string, unknown> = {}) => ({
  id: "a",
  header: "DB?",
  question: "DB?",
  options: [option("SQLite"), option("Postgres")],
  ...over,
});

function typeText(component: DialogComponent, text: string) {
  for (const ch of text) send(component, ch);
}

describe("notes", () => {
  test("a note on the custom row survives submitting the custom answer (BUG-05)", async () => {
    const res = await executeWith({ questions: [twoOption()] }, async (component) => {
      send(component, "down");
      send(component, "down");
      send(component, "n");
      typeText(component, "because reasons");
      send(component, "enter");
      send(component, "enter");
      typeText(component, "do the other thing");
      send(component, "enter");
    });
    const item = res.details.results[0];
    expect(item?.customInput).toBe("do the other thing");
    expect(item?.note).toBe("because reasons");
    expect(textOf(res)).toContain("reason");
  });

  test("a note on an unselected row is kept and attributed (BUG-07)", async () => {
    const res = await executeWith({ questions: [twoOption()] }, async (component) => {
      send(component, "n");
      typeText(component, "keep it free");
      send(component, "enter");
      send(component, "down");
      send(component, "enter");
    });
    const item = res.details.results[0];
    expect(item?.selectedLabels).toEqual(["Postgres"]);
    expect(item?.note).toBe("keep it free");
    expect(item?.noteRowKey).toBe("option:0");
  });

  test("an option-attached note survives a custom answer without re-homing (BUG-25)", async () => {
    const res = await executeWith({ questions: [twoOption()] }, async (component) => {
      send(component, "n");
      typeText(component, "maybe");
      send(component, "enter");
      send(component, "down");
      send(component, "down");
      send(component, "enter");
      typeText(component, "just asking stuff");
      send(component, "enter");
    });
    const item = res.details.results[0];
    expect(item?.customInput).toBe("just asking stuff");
    expect(item?.note).toBe("maybe");
    expect(item?.noteRowKey).toBe("option:0");
  });

  test("submitting an empty note deletes the existing note (BUG-07)", async () => {
    const res = await executeWith({ questions: [twoOption()] }, async (component) => {
      send(component, "n");
      typeText(component, "stale");
      send(component, "enter");
      send(component, "n");
      send(component, "\u007f");
      send(component, "\u007f");
      send(component, "\u007f");
      send(component, "\u007f");
      send(component, "\u007f");
      send(component, "enter");
      send(component, "enter");
    });
    const item = res.details.results[0];
    expect(item?.note).toBeUndefined();
  });
});

describe("multi-select", () => {
  test("space toggles options and both selections are reported (BUG-16)", async () => {
    const res = await executeWith(
      { questions: [twoOption({ multi: true })] },
      async (component) => {
        send(component, " ");
        send(component, "down");
        send(component, " ");
        send(component, "enter");
      },
    );
    const item = res.details.results[0];
    expect(item?.selectedLabels).toEqual(["SQLite", "Postgres"]);
    expect(item?.selected).toHaveLength(2);
  });

  test("space twice un-toggles an option", async () => {
    const res = await executeWith(
      { questions: [twoOption({ multi: true })] },
      async (component) => {
        const text = () => component.render(80).join("\n");
        send(component, " ");
        expect(text()).toContain("\u2611 SQLite");
        send(component, " ");
        expect(text()).toContain("\u2610 SQLite");
        send(component, "enter");
      },
    );
    const item = res.details.results[0];
    expect(item?.selectedLabels).toEqual(["SQLite"]);
  });
});

describe("unanswered status", () => {
  test("skipping a question reports skipped, not cancelled (BUG-08)", async () => {
    const res = await executeWith(
      {
        questions: [
          { id: "q1", header: "One", question: "First", options: [option("One"), option("Two")] },
          { id: "q2", header: "Two", question: "Second", options: [option("X"), option("Y")] },
        ],
      },
      async (component) => {
        send(component, "tab");
        send(component, "enter");
        send(component, "enter"); // review page: submit
      },
    );
    expect(res.details.results[0]?.unanswered).toBe(true);
    expect(res.details.results[1]?.selectedLabels).toEqual(["X"]);
    expect(textOf(res)).toContain("skipped, no answer");
    expect(textOf(res)).toContain("q2: X");
  });

  test("an empty custom submit does not advance (editor closes, nothing submitted)", async () => {
    const res = await executeWith({ questions: [twoOption()] }, async (component) => {
      send(component, "down");
      send(component, "down");
      send(component, "enter");
      send(component, "enter");
      send(component, "up");
      send(component, "enter");
    });
    const item = res.details.results[0];
    expect(item?.selectedLabels).toEqual(["Postgres"]);
    expect(item?.customInput).toBeUndefined();
  });
});
