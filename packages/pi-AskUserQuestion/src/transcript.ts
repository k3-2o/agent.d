import {
  type AgentToolResult,
  type Theme,
  type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { Text, type Component, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { CanonicalQuestion, AskUserQuestionResult } from "./types";
import { canonicalize, displayOptionLabels, sanitizeForDisplay } from "./normalize";
import { clipToCells, wordWrap } from "./text-layout";

function padToWidth(line: string, width: number): string {
  return `${line}${" ".repeat(Math.max(0, width - visibleWidth(line)))}`;
}

function normalizeTabs(text: string): string {
  return text.replace(/\t/g, "   ");
}

type HangingRow = { kind: "description"; text: string } | { kind: "note"; text: string };
type AskRow = { kind: "text"; text: string } | HangingRow | { kind: "rule"; label: string };

interface HangingShape {
  marker: string;
  continuation: string;
  markerTone: Parameters<Theme["fg"]>[0];
  bodyTone: Parameters<Theme["fg"]>[0];
  maxRows?: number;
}

const DESCRIPTION_SHAPE: HangingShape = {
  marker: "    \u21b3",
  continuation: "      ",
  markerTone: "dim",
  bodyTone: "toolOutput",
  maxRows: 2,
};

const NOTE_SHAPE: HangingShape = {
  marker: "    Note:",
  continuation: "    ",
  markerTone: "muted",
  bodyTone: "muted",
};

const RULE_LABEL_MIN_WIDTH = 12;
const RULE_EDGE_CELLS = 4;

function textRow(text: string): AskRow {
  return { kind: "text", text };
}

function descriptionRow(text: string): AskRow {
  return { kind: "description", text };
}

function ruleRow(label: string): AskRow {
  return { kind: "rule", label };
}

function noteRow(note: string): AskRow {
  return { kind: "note", text: note };
}

function selectionMarker(multi: boolean, picked: boolean): string {
  if (multi) return picked ? "\u2611" : "\u2610";
  return picked ? "\u25c9" : "\u25cb";
}

function outcomeFootnotes(details: AskUserQuestionResult, theme: Theme): AskRow[] {
  if (details.error) {
    return [textRow(`  ${theme.fg("dim", "\u2717 " + details.error)}`)];
  }
  if (details.cancelled || details.results.length === 0) {
    return [textRow(`  ${theme.fg("dim", "\u2717 Cancelled")}`)];
  }
  const timedOut = details.results.filter((item) => item.timedOut).length;
  const skipped = details.results.filter((item) => item.unanswered && !item.timedOut).length;
  const parts: string[] = [];
  if (timedOut > 0) parts.push(`\u25d0 ${timedOut} auto-selected after timeout`);
  if (skipped > 0) parts.push(`\u25b3 ${skipped} skipped`);
  return parts.length === 0 ? [] : [textRow(`  ${theme.fg("dim", parts.join(" \u00b7 "))}`)];
}

class AskBlock implements Component {
  private cachedWidth: number | undefined;
  private cachedLines: string[] | undefined;

  constructor(
    private readonly rows: AskRow[],
    private readonly theme: Theme,
  ) {}

  invalidate(): void {
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }

  render(width: number): string[] {
    if (this.cachedWidth === width && this.cachedLines) return this.cachedLines;
    const lines: string[] = [];
    for (const row of this.rows) {
      if (row.kind === "description" || row.kind === "note") {
        lines.push(...this.hangingLines(row, width));
        continue;
      }
      if (row.kind === "rule") {
        lines.push(...this.ruleLines(row.label, width));
        continue;
      }
      lines.push(...this.textLines(row.text, width));
    }
    this.cachedWidth = width;
    this.cachedLines = lines;
    return lines;
  }

  private textLines(text: string, width: number): string[] {
    return wrapTextWithAnsi(normalizeTabs(text), Math.max(1, width)).map((line) =>
      padToWidth(line, width),
    );
  }

  private ruleLines(label: string, width: number): string[] {
    const rule = this.theme.fg("borderMuted", "\u2500".repeat(width));
    if (width < RULE_LABEL_MIN_WIDTH)
      return [rule, ...this.textLines(this.theme.fg("muted", label), width)];
    const budget = Math.max(1, width - RULE_EDGE_CELLS - 1);
    const shown = visibleWidth(label) <= budget ? label : clipToCells(label, budget);
    const fill = Math.max(1, width - RULE_EDGE_CELLS - visibleWidth(shown));
    const edge = this.theme.fg("borderMuted", "\u2500");
    return [`${edge}${edge} ${this.theme.fg("muted", shown)} ${edge.repeat(fill)}`];
  }

  private hangingLines(row: HangingRow, width: number): string[] {
    const shape = row.kind === "note" ? NOTE_SHAPE : DESCRIPTION_SHAPE;
    const gutter = Math.max(visibleWidth(shape.marker) + 1, visibleWidth(shape.continuation));
    const budget = Math.max(1, width - gutter);
    const wrapped = normalizeTabs(row.text)
      .split("\n")
      .flatMap((segment) => wordWrap(segment, budget));
    const shown = (wrapped.length === 0 ? [""] : wrapped).slice(0, shape.maxRows ?? wrapped.length);
    const overflowed = shape.maxRows !== undefined && wrapped.length > shape.maxRows;
    return shown.map((line, index) => {
      const isLastRow = index === shown.length - 1;
      const body = `${line}${isLastRow && overflowed ? "\u2026" : ""}`;
      const gutterText =
        index === 0 ? this.theme.fg(shape.markerTone, shape.marker) + " " : shape.continuation;
      return padToWidth(`${gutterText}${this.theme.fg(shape.bodyTone, body)}`, width);
    });
  }
}

export interface AskRendererState {
  stashed?: AskUserQuestionResult;
  permanent?: boolean;
}

interface RenderContext {
  state?: AskRendererState;
  invalidate?: () => void;
}

function barLabel(question: CanonicalQuestion, sharedHeaders: string[], named: boolean): string {
  const uniqueHeader =
    question.header && !sharedHeaders.includes(question.header) ? question.header : undefined;
  const name = uniqueHeader ?? (named ? question.id : undefined);
  const parts: string[] = [];
  if (name) parts.push(`[${name}]`);
  if (question.options.length > 0) parts.push(`options:${question.options.length}`);
  if (question.multi) parts.push("multi");
  return parts.join(" \u00b7 ");
}

export function renderCall(args: unknown, theme: Theme, context?: RenderContext): Component {
  const canonical = (() => {
    try {
      return canonicalize(args);
    } catch {
      return undefined;
    }
  })();
  const lines: AskRow[] = [];
  const title = theme.fg("toolTitle", theme.bold("AskUserQuestion"));

  if (!canonical || canonical.questions.length === 0) {
    return new AskBlock(
      [textRow(title), textRow(theme.fg("warning", "  (no question details)"))],
      theme,
    );
  }

  const meta = [
    canonical.questions.length > 1 ? `${canonical.questions.length} questions` : undefined,
    canonical.timeoutSeconds > 0 ? `timeout ${canonical.timeoutSeconds}s` : undefined,
  ]
    .filter(Boolean)
    .join(" \u00b7 ");
  lines.push(textRow(`${title}${meta ? ` ${theme.fg("muted", meta)}` : ""}`));

  const state = context?.state;
  const details = state?.stashed;
  const answered = details !== undefined && !details.cancelled && details.results.length > 0;
  if (state && state.stashed !== undefined && state.permanent !== true) {
    state.permanent = true;
  }
  const byId = answered
    ? new Map(details.results.map((item) => [item.id, item] as const))
    : undefined;

  const headers = canonical.questions.map((item) => item.header);
  const sharedHeaders = headers.filter(
    (header, index): header is string => header !== undefined && headers.indexOf(header) !== index,
  );
  const batched = canonical.questions.length > 1;
  for (const question of canonical.questions) {
    lines.push(ruleRow(barLabel(question, sharedHeaders, batched)));
    const display = displayOptionLabels(question.options, question.recommended);
    lines.push(textRow(theme.fg("text", question.question)));

    const item = byId?.get(question.id);
    const picked = new Set<string>(item?.selected ?? []);
    let notePlaced = false;
    display.forEach((label, index) => {
      const option = question.options[index];
      const isPicked = item !== undefined && option !== undefined && picked.has(option.value);
      const marker = selectionMarker(question.multi, isPicked);
      lines.push(
        textRow(
          `  ${theme.fg(isPicked ? "success" : "dim", marker)} ${theme.fg(isPicked ? "toolOutput" : "muted", sanitizeForDisplay(label))}`,
        ),
      );
      const description = option?.description?.trim();
      if (description) lines.push(descriptionRow(sanitizeForDisplay(description)));
      if (item?.note && item.noteRowKey === `option:${index}`) {
        lines.push(noteRow(item.note));
        notePlaced = true;
      }
    });
    if (item?.customInput !== undefined) {
      const [first, ...rest] = item.customInput.split("\n");
      lines.push(textRow(`  ${theme.fg("success", "\u270e")} ${theme.fg("text", first ?? "")}`));
      for (const continuation of rest) lines.push(textRow(`    ${theme.fg("text", continuation)}`));
    }
    if (item?.note && (item.noteRowKey === "other" || !notePlaced)) {
      lines.push(noteRow(item.note));
    }
  }

  if (details) lines.push(...outcomeFootnotes(details, theme));

  return new AskBlock(lines, theme);
}

function answerLines(result: AgentToolResult<AskUserQuestionResult>, theme: Theme): string[] {
  const details = result.details;
  const lines: string[] = [];

  if (!details) {
    const message =
      result.content[0]?.type === "text" && result.content[0].text
        ? result.content[0].text
        : "No answer";
    return [theme.fg("warning", `\u2717 ${message}`)];
  }
  if (details.error) {
    return [theme.fg("warning", `\u2717 ${details.error}`)];
  }
  if (details.cancelled || details.results.length === 0) {
    return [theme.fg("warning", "\u2717 Cancelled")];
  }

  const multiple = details.results.length > 1;
  for (const item of details.results) {
    const header = item.header ? theme.fg("muted", `[${item.header}] `) : "";
    const scope = multiple ? `${header}${theme.fg("text", item.question)} \u2192 ` : "";
    const timedOut = item.timedOut ? theme.fg("dim", " (auto-selected after timeout)") : "";

    if (item.customInput !== undefined) {
      const [first, ...rest] = item.customInput.split("\n");
      lines.push(
        `${scope}${theme.fg("success", "\u2713")} ${theme.fg("muted", "(custom)")} ${theme.fg("text", first ?? "")}${timedOut}`,
      );
      for (const line of rest) lines.push(`    ${theme.fg("text", line)}`);
    } else if (item.selectedLabels.length > 0) {
      const shown = displayOptionLabels(
        item.options.map((option) => ({
          label: option.label,
          value: option.value ?? option.label,
        })),
        item.recommended,
      );
      const labels = item.selectedLabels.map((raw) => {
        const index = item.options.findIndex((option) => option.label === raw);
        return index >= 0 ? (shown[index] ?? raw) : raw;
      });
      const answer = item.multi ? labels.join(", ") : (labels[0] ?? item.selectedLabels[0] ?? "");
      lines.push(
        `${scope}${theme.fg("success", "\u2713")} ${theme.fg("toolOutput", answer)}${timedOut}`,
      );
    } else {
      const reason = item.unanswered ? "skipped - no answer" : "unanswered";
      lines.push(`${scope}${theme.fg("warning", `\u2717 ${reason}`)}`);
    }

    if (item.note) {
      lines.push(`    ${theme.fg("muted", `Note: ${item.note}`)}`);
    }
  }
  return lines;
}

export function renderResult(
  result: AgentToolResult<AskUserQuestionResult>,
  _options: ToolRenderResultOptions,
  theme: Theme,
  context?: RenderContext,
): Component {
  const state = context?.state;
  if (state && state.stashed === result.details) {
    if (state.permanent) {
      return new Text("", 0, 0);
    }
    return new Text(answerLines(result, theme).join("\n"), 0, 0);
  }
  if (state) {
    state.stashed = result.details;
    const invalidate = context?.invalidate;
    if (invalidate) {
      setTimeout(() => {
        try {
          invalidate();
        } catch {}
      }, 0);
    }
  }
  return new Text(answerLines(result, theme).join("\n"), 0, 0);
}
