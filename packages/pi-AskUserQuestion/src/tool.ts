import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { askUserQuestionParamsSchema } from "./schema";
import { canonicalize } from "./normalize";
import { validateCanonical, validateRawParams } from "./validate";
import { createSlot, type Slot } from "./gate";
import { componentFor } from "./dialog";
import { renderCall, renderResult, type AskRendererState } from "./transcript";
import {
  CANCELLED_BEFORE_DISPLAY_TEXT,
  CANCELLED_TEXT,
  buildSingleResponse,
  formatResultItem,
} from "./respond";
import type { AskUserQuestionResult, CanonicalAsk, DialogResult, ResultItem } from "./types";

function cancelledResult(): AskUserQuestionResult {
  return { results: [], cancelled: true };
}

const ASK_WAITING_NOTIFY = "AskUserQuestion: waiting for your answer...";
const ANSWER_RECEIVED_NOTIFY = "AskUserQuestion: answer received";

function notifyBestEffort(
  ctx: {
    ui: { notify(message: string, level?: "info" | "warning" | "error"): void };
  },
  message: string,
): void {
  try {
    ctx.ui.notify(message, "info");
  } catch (error) {
    // Boundary: the dialog is the source of truth; a failed toast must not fail the answer.
    console.warn("AskUserQuestion: notify failed", message, error);
  }
}

export function createAskUserQuestionDefinition(options?: {
  slot?: Slot;
}): ToolDefinition<typeof askUserQuestionParamsSchema, AskUserQuestionResult, AskRendererState> {
  const slot = options?.slot ?? createSlot();
  return {
    name: "AskUserQuestion",
    label: "Ask User Question",
    description:
      "Pause execution and ask the user a question. Ask only when the answer would change what you do next " +
      "and guessing is costly or hard to reverse; otherwise pick a safe reversible default. " +
      "Every question must target a real ambiguity.",
    parameters: askUserQuestionParamsSchema,
    promptSnippet: "Ask the user a question",
    executionMode: "sequential",
    prepareArguments(args) {
      if (!args || typeof args !== "object") return args as never;
      try {
        const canonical = canonicalize(args);
        if (canonical.questions.length === 0) return args as never;
        return {
          questions: canonical.questions.map((question) => ({
            ...(question.id ? { id: question.id } : {}),
            question: question.question,
            ...(question.header ? { header: question.header } : {}),
            options: question.options.map((option) => ({
              label: option.label,
              ...(option.description ? { description: option.description } : {}),
            })),
            ...(question.recommended !== undefined ? { recommended: question.recommended } : {}),
            ...(question.multi ? { multi: true } : {}),
          })),
        } as never;
      } catch {
        return args as never;
      }
    },
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const rawError = validateRawParams(params);
      if (rawError) {
        return {
          content: [{ type: "text" as const, text: rawError }],
          details: { results: [], error: rawError },
          isError: true,
        };
      }
      let canonical: CanonicalAsk;
      try {
        canonical = canonicalize(params);
      } catch {
        canonical = { questions: [] };
      }
      const validationError = validateCanonical(canonical);
      if (validationError) {
        return {
          content: [{ type: "text" as const, text: validationError }],
          details: { results: [], error: validationError },
          isError: true,
        };
      }
      if (!ctx.hasUI) {
        return {
          content: [
            {
              type: "text" as const,
              text: "Error: UI not available (running in non-interactive mode)",
            },
          ],
          details: { results: [], error: "UI not available" },
          isError: true,
        };
      }
      if (signal?.aborted) {
        return {
          content: [{ type: "text" as const, text: CANCELLED_BEFORE_DISPLAY_TEXT }],
          details: cancelledResult(),
        };
      }

      try {
        const lease = await slot.acquireSlot(signal);
        notifyBestEffort(ctx, ASK_WAITING_NOTIFY);

        try {
          const result = await ctx.ui.custom<DialogResult | null>((tui, theme, _kb, done) =>
            componentFor(canonical.questions, { tui, theme, signal, done }),
          );

          if (!result) {
            return {
              content: [{ type: "text" as const, text: CANCELLED_TEXT }],
              details: cancelledResult(),
            };
          }

          notifyBestEffort(ctx, ANSWER_RECEIVED_NOTIFY);

          const details: AskUserQuestionResult = { results: result.results };
          if (canonical.questions.length === 1 && result.results.length === 1) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: buildSingleResponse(result.results[0] as ResultItem),
                },
              ],
              details,
            };
          }
          const text = `User answers:\n${result.results
            .map((item) =>
              formatResultItem(
                item,
                canonical.questions.find((question) => question.id === item.id),
              ),
            )
            .join("\n")}`;
          return { content: [{ type: "text" as const, text }], details };
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") {
            return {
              content: [{ type: "text" as const, text: CANCELLED_TEXT }],
              details: cancelledResult(),
            };
          }
          throw error;
        } finally {
          lease.release();
        }
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return {
            content: [{ type: "text" as const, text: CANCELLED_BEFORE_DISPLAY_TEXT }],
            details: cancelledResult(),
          };
        }
        throw error;
      }
    },
    renderCall,
    renderResult,
  };
}
