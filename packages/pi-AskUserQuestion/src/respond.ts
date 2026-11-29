import { displayOptionLabels } from "./normalize";
import { interpretResultItem } from "./result-interpretation";
import type { CanonicalQuestion, ResultItem } from "./types";

export const CANCELLED_TEXT =
  "User cancelled the question. Do not proceed with assumptions - wait for the user's next instruction.";

export const CANCELLED_BEFORE_DISPLAY_TEXT =
  "Question cancelled before displaying. Do not proceed with " +
  "assumptions - wait for the user's next instruction.";

export function formatResultItem(item: ResultItem, canonical?: CanonicalQuestion): string {
  const displayLabels = canonical
    ? displayOptionLabels(canonical.options, canonical.recommended)
    : (item.options?.map((option) => option.label) ?? []);
  const interpretation = interpretResultItem(item, displayLabels);
  if (interpretation.kind === "custom") {
    const input = interpretation.text
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    return `${item.id} (custom):\n${input}`;
  }
  if (interpretation.kind === "selected") {
    return `${item.id}: ${interpretation.labels.join(", ")}`;
  }
  return interpretation.wasSkipped ? `${item.id}: (skipped, no answer)` : `${item.id}: (cancelled)`;
}

function indented(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return value
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

export function buildSingleResponse(item: ResultItem): string {
  const interpretation = interpretResultItem(
    item,
    item.options?.map((option) => option.label) ?? [],
  );
  if (interpretation.kind === "custom") {
    const input = indented(interpretation.text) ?? "";
    return `User provided custom input: ${input}`;
  }
  if (interpretation.kind === "selected") {
    return `User selected: ${interpretation.labels.join(", ")}`;
  }
  return "User cancelled the question";
}
