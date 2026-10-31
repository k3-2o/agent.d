import type { Component } from "@earendil-works/pi-tui";
import { createAskUserQuestionDefinition } from "../index";

export const plainTheme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
  bg: (_color: string, text: string) => text,
} as never;

const keys: Record<string, string> = {
  up: "\u001b[A",
  down: "\u001b[B",
  left: "\u001b[D",
  right: "\u001b[C",
  enter: "\r",
  esc: "\u001b",
  tab: "\t",
  shiftTab: "\u001b[Z",
  space: " ",
  pageUp: "\u001b[5~",
  pageDown: "\u001b[6~",
  ctrlO: "\u000f",
};

export interface DialogComponent extends Component {
  handleInput(data: string): void;
  dispose(): void;
}

function makeCtx(script: (component: DialogComponent) => unknown): never {
  return {
    hasUI: true,
    ui: {
      notify: () => {},
      custom: (
        factory: (
          tui: unknown,
          theme: unknown,
          kb: unknown,
          done: (value: unknown) => void,
        ) => unknown,
      ) =>
        new Promise((resolve) => {
          const component = factory(
            { requestRender: () => {} },
            plainTheme,
            null,
            resolve,
          ) as DialogComponent;
          script(component);
        }),
    },
    abort: () => {},
  } as never;
}

export function executeWith(params: unknown, script?: (component: DialogComponent) => unknown) {
  const def = createAskUserQuestionDefinition();
  return def.execute(
    "test",
    params as never,
    undefined,
    undefined,
    makeCtx(script ?? (async () => {})),
  );
}

export function send(component: DialogComponent, key: string) {
  component.handleInput(keys[key] ?? key);
}

export interface TextishResult {
  readonly content: readonly { type: string; text?: string }[];
}

export function textOf(result: TextishResult): string {
  const block = result.content[0];
  return block && block.type === "text" && block.text ? block.text : "";
}
