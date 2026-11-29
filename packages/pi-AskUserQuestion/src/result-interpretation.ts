import type { ResultItem } from "./types";

type ResultInterpretation =
  | { kind: "custom"; text: string }
  | { kind: "selected"; labels: string[] }
  | { kind: "empty"; wasSkipped: boolean };

export function interpretResultItem(
  item: ResultItem,
  displayLabels: string[],
): ResultInterpretation {
  if (item.customInput !== undefined) {
    return { kind: "custom", text: item.customInput };
  }
  if (item.selectedLabels.length > 0) {
    const labels = item.selectedLabels.map((label) => {
      const index = item.options?.findIndex((option) => option.label === label) ?? -1;
      return index >= 0 ? (displayLabels[index] ?? label) : label;
    });
    return { kind: "selected", labels };
  }
  return { kind: "empty", wasSkipped: item.unanswered === true };
}
