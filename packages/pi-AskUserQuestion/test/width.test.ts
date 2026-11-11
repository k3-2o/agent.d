import { describe, expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { componentFor } from "../src/dialog";
import { wordWrap } from "../src/text-layout";
import { plainTheme } from "./helpers";
import { createAskUserQuestionDefinition } from "../index";

const WIDE = "한국어 옵션과 이모지 🚀 를 테스트합니다 please wrap nicely";

describe("wordWrap", () => {
  test("every line fits the cell budget with wide characters", () => {
    for (const width of [8, 16, 24, 40]) {
      for (const line of wordWrap(WIDE, width)) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }
  });

  test("hard-splits a single word wider than the budget", () => {
    const lines = wordWrap("a".repeat(30), 10);
    expect(lines.every((line) => visibleWidth(line) <= 10)).toBe(true);
    expect(lines.join("")).toBe("a".repeat(30));
  });

  test("empty input yields one empty line", () => {
    expect(wordWrap("", 20)).toEqual([""]);
  });
});

describe("dialog render width audit", () => {
  const brief = () =>
    componentFor(
      [
        {
          id: "w",
          question: WIDE,
          options: [
            {
              label: "옵션 하나: 한국어입니다 🚀✨",
              value: "korean",
              description: "설명 텍스트도 한글과 ☑️ 이모지로 길게 작성해서 줄바꿈을 확인합니다",
            },
            { label: "Use ☑️ checkbox or 🚀 rocket now", value: "emoji" },
          ],
          multi: false,
        },
      ],
      {
        tui: { requestRender: () => {} } as never,
        theme: plainTheme,
        done: () => {},
      },
    );

  test("no line exceeds the component width at any tested width", () => {
    for (const width of [60, 46, 32, 24]) {
      const component = brief();
      for (const line of component.render(width)) {
        expect(
          visibleWidth(line),
          `width=${width} line=${JSON.stringify(line)}`,
        ).toBeLessThanOrEqual(width);
      }
      component.dispose();
    }
  });

  test("multi-question tab strip never exceeds the width, including the collapsed window", () => {
    for (const width of [60, 46, 32, 24]) {
      const component = componentFor(
        Array.from({ length: 12 }, (_, i) => ({
          id: `q${i + 1}`,
          question: `Which option for item ${i + 1}? With enough text to wrap across lines.`,
          options: [
            { label: "Option A", value: `a${i}` },
            { label: "Option B", value: `b${i}` },
          ],
          multi: i % 2 === 0,
        })),
        {
          tui: { requestRender: () => {} } as never,
          theme: plainTheme,
          done: () => {},
        },
      );
      const withInput = component as typeof component & {
        handleInput(data: string): void;
      };
      for (const line of component.render(width)) {
        expect(
          visibleWidth(line),
          `width=${width} line=${JSON.stringify(line)}`,
        ).toBeLessThanOrEqual(width);
      }
      // advance near the end to exercise the collapsed window at a deep index
      for (let i = 0; i < 11; i++) withInput.handleInput("\t");
      for (const line of component.render(width)) {
        expect(
          visibleWidth(line),
          `width=${width} q11 line=${JSON.stringify(line)}`,
        ).toBeLessThanOrEqual(width);
      }
      component.dispose();
    }
  });

  test("no line breaks mid-grapheme", () => {
    const component = componentFor(
      [
        {
          id: "w",
          question:
            "Combine: e\u0301moji \ud83c\udff4\u200d\u2620\ufe0f flag and \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67 family",
          options: [
            {
              label:
                "\ud83c\udf1f ZWJ \u200d joins: \ud83d\udc31\u200d\ud83d\udcb0, \u2728\ufe0f VS16",
              value: "z",
            },
            { label: "accentu\u0301 and pre\u0301composed", value: "a" },
          ],
          multi: false,
        },
      ],
      {
        tui: { requestRender: () => {} } as never,
        theme: plainTheme,
        done: () => {},
      },
    );
    const lines = component.render(24);
    const ansi = new RegExp(String.fromCharCode(27) + "\\[[\\d;]*m", "g");
    for (const line of lines) {
      const whole = line.replace(ansi, "");
      expect(whole.endsWith("\u200d")).toBe(false);
      if (whole.trim() !== "") {
        const first = whole.trim()[0]!;
        expect(first === "\u200d" || first === "\ufe0f").toBe(false);
      }
    }
    component.dispose();
  });
});

describe("transcript renderers", () => {
  const def = createAskUserQuestionDefinition();

  test("renderCall wraps within budget with wide characters", () => {
    const call = def.renderCall!(
      {
        questions: [
          {
            id: "x",
            header: "Wide",
            question: WIDE,
            options: [{ label: "옵션 ☑️" }, { label: "Short" }],
          },
        ],
      },
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    for (const width of [60, 30]) {
      for (const line of call.render(width)) {
        expect(
          visibleWidth(line),
          `width=${width} line=${JSON.stringify(line)}`,
        ).toBeLessThanOrEqual(width);
      }
    }
  });

  test("renderResult renders cancelled as a single warning line", () => {
    const result = def.renderResult!(
      {
        content: [{ type: "text", text: "User cancelled the question" }],
        details: { results: [], cancelled: true },
      },
      {} as never,
      plainTheme as never,
      undefined as never,
    ) as { render(width: number): string[] };
    const lines = result.render(60);
    expect(lines.filter((l) => l.includes("\u2717 Cancelled")).length).toBe(1);
  });
});
