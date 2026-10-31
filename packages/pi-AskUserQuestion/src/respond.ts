import type { CanonicalQuestion, ResultItem } from "./types";
import { displayOptionLabels } from "./normalize";

export const CANCELLED_TEXT =
  "User cancelled the question. Do not proceed with assumptions - wait for the user's next instruction.";

export const CANCELLED_BEFORE_DISPLAY_TEXT =
  "Question cancelled before displaying. Do not proceed with " +
  "assumptions - wait for the user's next instruction.";

export function formatResultItem(item: ResultItem, canonical?: CanonicalQuestion): string {
  if (item.customInput !== undefined) {
    const input = item.customInput
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    const lines: string[] = [`${item.id} (custom):\n${input}`];
    if (item.note) lines.push(`  (note) ${item.note}`);
    if (item.timedOut) lines.push("  (auto-selected after timeout)");
    return lines.join("\n");
  }
  if (item.selectedLabels.length > 0) {
    const display = canonical
      ? displayOptionLabels(canonical.options, canonical.recommended)
      : item.options.map((option) => option.label);
    const shown = item.selectedLabels.map((label) => {
      const index = item.options.findIndex((option) => option.label === label);
      return index >= 0 ? (display[index] ?? label) : label;
    });
    const suffix = item.timedOut ? " (auto-selected after timeout)" : "";
    const lines: string[] = [`${item.id}: ${shown.join(", ")}${suffix}`];
    if (item.note) lines.push(`  (note) ${item.note}`);
    return lines.join("\n");
  }
  if (item.unanswered) {
    return `${item.id}: (skipped, no answer)`;
  }
  return `${item.id}: (cancelled)`;
}

function indented(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return value
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

export function buildSingleResponse(item: ResultItem): string {
  if (item.customInput !== undefined) {
    const input = indented(item.customInput) ?? "";
    const timedOut = item.timedOut ? " (auto-selected after timeout)" : "";
    let text = `User provided custom input: ${input}${timedOut}`;
    if (item.note) text += `\nUser added note: ${item.note}`;
    return text;
  }
  const parts: string[] = [];
  if (item.selectedLabels.length > 0) {
    const selectedText = `User selected: ${item.selectedLabels.join(", ")}`;
    parts.push(item.timedOut ? `${selectedText} (auto-selected after timeout)` : selectedText);
  }
  if (item.note) parts.push(`User added note: ${item.note}`);
  if (parts.length > 0) return parts.join("\n");
  return "User cancelled the question";
}
