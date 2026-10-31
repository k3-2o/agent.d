import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  truncateToWidth,
  type Component,
  type TUI,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { wordWrap } from "./text-layout";
import type { CanonicalQuestion, DialogResult, ResultItem } from "./types";
import {
  OTHER_LABEL,
  RECOMMENDED_SUFFIX,
  displayOptionLabels,
  sanitizeForDisplay,
} from "./normalize";

interface PerQuestionState {
  selected: Set<string>;
  customInput?: string;
  note?: string;
  noteRowKey?: string;
  cursor: number;
  scrollOffset: number;
}

interface RowOption {
  kind: "option";
  index: number;
  label: string;
  value: string;
  description?: string;
  recommended: boolean;
}

interface RowOther {
  kind: "other";
  label: string;
}

type DialogRow = RowOption | RowOther;

const DESCRIPTION_GUTTER = "     ";

function descriptionBudget(width: number): number {
  return Math.max(1, width - DESCRIPTION_GUTTER.length);
}
const MAX_DESC_ROWS = 2;
const MAX_QUESTION_ROWS = 4;

interface ComponentOptions {
  timeoutMs: number;
  tui: TUI;
  theme: Theme;
  signal?: AbortSignal;
  clock?: Clock;
  done: (result: DialogResult | null) => void;
}

interface Clock {
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const defaultClock: Clock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as number),
};

export function componentFor(
  questions: CanonicalQuestion[],
  options: ComponentOptions,
): Component & { dispose(): void } {
  const { timeoutMs, theme, tui, done, signal, clock = defaultClock } = options;

  const states: PerQuestionState[] = questions.map((question) => {
    const recommended = Number.isInteger(question.recommended)
      ? (question.recommended as number)
      : -1;
    const lastOption = Math.max(0, question.options.length - 1);
    return {
      selected: new Set<string>(),
      cursor: Math.min(Math.max(recommended, 0), lastOption),
      scrollOffset: 0,
    };
  });

  let questionIndex = 0;
  let mode: "options" | "editor" = "options";
  let editorTitle = "";
  let finished = false;
  const autoSelected = new Set<number>();

  const editorTheme: EditorTheme = {
    borderColor: (text: string) => theme.fg("accent", text),
    selectList: {
      selectedPrefix: (text: string) => theme.fg("accent", text),
      selectedText: (text: string) => theme.fg("accent", text),
      description: (text: string) => theme.fg("muted", text),
      scrollInfo: (text: string) => theme.fg("dim", text),
      noMatch: (text: string) => theme.fg("warning", text),
    },
  };
  const editor = new Editor(tui, editorTheme);

  let lastActivity = clock.now();
  let timer: unknown;

  function startTimer(): void {
    if (timeoutMs <= 0 || timer) return;
    timer = clock.setInterval(() => {
      if (finished) return;
      if (clock.now() - lastActivity < timeoutMs) {
        tui.requestRender();
        return;
      }
      if (mode === "editor") return;
      fireTimeout();
    }, 1000);
    (timer as { unref?: () => void } | undefined)?.unref?.();
  }

  function stopTimer(): void {
    if (!timer) return;
    clock.clearInterval(timer);
    timer = undefined;
  }

  function resetTimer(): void {
    lastActivity = clock.now();
    stopTimer();
    startTimer();
  }

  function fireTimeout(): void {
    if (finished) return;
    applyAutoSelection();
    finish();
  }

  function applyAutoSelection(): void {
    questions.forEach((question, index) => {
      const state = states[index];
      if (!state || state.selected.size > 0 || state.customInput !== undefined) return;
      if (!Number.isInteger(question.recommended)) return;
      const index2 = Math.min(
        Math.max(question.recommended as number, 0),
        Math.max(0, question.options.length - 1),
      );
      const option = question.options[index2];
      if (option) {
        state.selected.add(option.value);
        autoSelected.add(index);
      }
    });
  }

  function rowsFor(index: number): DialogRow[] {
    const question = questions[index];
    if (!question) return [];
    const display = displayOptionLabels(question.options, question.recommended);
    const rows: DialogRow[] = question.options.map((option, i) => ({
      kind: "option",
      index: i,
      label: display[i] ?? sanitizeForDisplay(option.label),
      value: option.value,
      description: option.description,
      recommended: question.recommended === i,
    }));
    rows.push({ kind: "other", label: OTHER_LABEL });
    return rows;
  }

  function rowKey(row: DialogRow): string {
    return row.kind === "option" ? `option:${row.index}` : row.kind;
  }

  function rowChecked(state: PerQuestionState, row: DialogRow): boolean {
    if (row.kind === "other") return state.customInput !== undefined;
    if (row.kind === "option") return state.selected.has(row.value);
    return false;
  }

  function clearNote(state: PerQuestionState): void {
    state.note = undefined;
    state.noteRowKey = undefined;
  }

  function advance(): void {
    if (questionIndex < questions.length - 1) {
      questionIndex += 1;
      tui.requestRender();
      return;
    }
    finish();
  }

  function finishCancel(): void {
    if (finished) return;
    finished = true;
    stopTimer();
    signal?.removeEventListener("abort", onAbort);
    done(null);
  }

  function finish(): void {
    if (finished) return;
    finished = true;
    stopTimer();
    signal?.removeEventListener("abort", onAbort);
    done(buildResult());
  }

  const onAbort = () => finishCancel();

  function buildResult(): DialogResult {
    const results: ResultItem[] = questions.map((question, index) => {
      const state = states[index];
      const selected: string[] = [];
      const selectedLabels: string[] = [];
      for (const value of question.options.map((option) => option.value)) {
        if (state?.selected.has(value)) {
          const option = question.options.find((candidate) => candidate.value === value);
          selected.push(value);
          if (option) selectedLabels.push(option.label);
        }
      }
      const answered =
        selected.length > 0 || state?.customInput !== undefined || state?.note !== undefined;
      const item: ResultItem = {
        id: question.id,
        question: question.question,
        options: question.options.map((option) => ({
          label: option.label,
          value: option.value,
          ...(option.description ? { description: option.description } : {}),
        })),
        multi: question.multi,
        selected,
        selectedLabels,
        customInput: state?.customInput,
        note: state?.note,
        ...(state?.noteRowKey !== undefined ? { noteRowKey: state.noteRowKey } : {}),
        ...(!answered ? { unanswered: true } : {}),
        ...(autoSelected.has(index) ? { timedOut: true } : {}),
      };
      if (question.header) item.header = question.header;
      if (question.recommended !== undefined) item.recommended = question.recommended;
      return item;
    });
    return { results, timedOut: autoSelected.size > 0 };
  }

  function openEditor(target: "custom" | "note", row: DialogRow): void {
    const question = questions[questionIndex];
    const state = states[questionIndex];
    if (!question || !state) return;
    mode = "editor";
    if (target === "custom") {
      editorTitle = "Type your answer";
      editor.setText(state.customInput ?? "");
    } else {
      const isReedit = state.noteRowKey === rowKey(row);
      editorTitle = `Note for ${row.kind === "option" ? row.label : "custom answer"}`;
      editor.setText(isReedit && state.note !== undefined ? state.note : "");
    }
    editor.onSubmit = (value: string) => {
      mode = "options";
      resetTimer();
      const trimmed = value.trim();
      if (target === "custom") {
        if (trimmed) {
          state.customInput = trimmed;
          state.selected.clear();
          advance();
        }
      } else if (trimmed) {
        state.note = trimmed;
        state.noteRowKey = rowKey(row);
      } else {
        clearNote(state);
      }
      tui.requestRender();
    };
    tui.requestRender();
  }

  function leaveEditor(): void {
    mode = "options";
    editor.setText("");
    resetTimer();
    tui.requestRender();
  }

  function handleInput(data: string): void {
    if (finished) return;
    lastActivity = clock.now();
    cachedLines = undefined;

    if (mode === "editor") {
      if (matchesKey(data, Key.escape)) {
        leaveEditor();
        return;
      }
      editor.handleInput(data);
      refresh();
      return;
    }

    const question = questions[questionIndex];
    const state = states[questionIndex];
    if (!question || !state) return;
    const rows = rowsFor(questionIndex);

    if (matchesKey(data, Key.escape)) {
      finishCancel();
      return;
    }
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
      if (questionIndex < questions.length - 1) {
        questionIndex += 1;
        refresh();
      }
      return;
    }
    if (data === "\u001b[Z" || matchesKey(data, Key.left)) {
      if (questionIndex > 0) {
        questionIndex -= 1;
        refresh();
      }
      return;
    }
    if (matchesKey(data, Key.pageUp)) {
      state.scrollOffset = Math.max(0, state.scrollOffset - 8);
      refresh();
      return;
    }
    if (matchesKey(data, Key.pageDown)) {
      state.scrollOffset += 8;
      refresh();
      return;
    }
    if (matchesKey(data, Key.up)) {
      state.cursor = Math.max(0, state.cursor - 1);
      refresh();
      return;
    }
    if (matchesKey(data, Key.down)) {
      state.cursor = Math.min(Math.max(0, rows.length - 1), state.cursor + 1);
      refresh();
      return;
    }

    if (data === " " && question.multi) {
      const toggleRow = rows[state.cursor];
      if (toggleRow && toggleRow.kind === "option") {
        const option = question.options[toggleRow.index];
        if (option) {
          if (state.selected.has(option.value)) state.selected.delete(option.value);
          else state.selected.add(option.value);
          state.customInput = undefined;
          refresh();
        }
      }
      return;
    }

    const row = rows[state.cursor];
    if (!row) return;

    if (data === "n" || data === "N") {
      if (row.kind === "option" || row.kind === "other") openEditor("note", row);
      return;
    }

    const isEnter = matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === "\n";
    if (!isEnter) return;

    if (row.kind === "other") {
      openEditor("custom", row);
      return;
    }
    const option = question.options[row.index];
    if (!option) return;
    if (question.multi) {
      state.selected.add(option.value);
    } else {
      state.selected = new Set([option.value]);
    }
    state.customInput = undefined;
    advance();
  }

  function refresh(): void {
    cachedLines = undefined;
    tui.requestRender();
  }

  let cachedLines: string[] | undefined;
  let cachedWidth = 0;
  let cachedHeight = 0;

  function render(width: number): string[] {
    const terminalRows = process.stdout.rows ?? 40;
    if (
      timeoutMs <= 0 &&
      cachedLines !== undefined &&
      cachedWidth === width &&
      cachedHeight === terminalRows
    ) {
      return cachedLines;
    }
    cachedWidth = width;
    cachedHeight = terminalRows;
    const inner = Math.max(1, width - 4);
    const lines: string[] = [];
    const add = (text: string) => lines.push(truncateToWidth(text, width));

    add(theme.fg("accent", theme.bold("\u2500".repeat(width))));

    const question = questions[questionIndex];
    const state = states[questionIndex];

    const headerParts: string[] = [];
    if (questions.length > 1) headerParts.push(`${questionIndex + 1}/${questions.length}`);
    if (question?.header) headerParts.push(question.header);
    if (headerParts.length > 0) {
      add(theme.fg("muted", `  ${headerParts.join("  \u00b7  ")}`));
    }
    if (question) {
      const wrapped = wordWrap(sanitizeForDisplay(question.question), inner).slice(
        0,
        MAX_QUESTION_ROWS,
      );
      for (const line of wrapped) add(`  ${theme.fg("text", line)}`);
      lines.push("");
    }

    if (mode === "editor") {
      add(`  ${theme.fg("muted", editorTitle)}`);
      lines.push("");
      for (const line of editor.render(inner)) add(` ${line}`);
      lines.push("");
      add(theme.fg("dim", "  Enter to submit  \u2022  Esc to go back"));
    } else if (question && state) {
      const block = optionBlock(state, inner);
      const cursorStart = block.starts[state.cursor] ?? 0;
      const cursorEnd =
        state.cursor + 1 < block.starts.length
          ? (block.starts[state.cursor + 1] ?? block.lines.length)
          : block.lines.length;
      const trailing = 4;
      const available = Math.max(4, Math.min(20, terminalRows - lines.length - trailing));
      if (cursorStart < state.scrollOffset || cursorEnd > state.scrollOffset + available) {
        state.scrollOffset = Math.max(0, cursorEnd - available);
      }
      state.scrollOffset = Math.min(
        Math.max(0, block.lines.length - available),
        state.scrollOffset,
      );
      for (const line of block.lines.slice(state.scrollOffset, state.scrollOffset + available)) {
        add(line);
      }
      if (state.scrollOffset > 0 || state.scrollOffset + available < block.lines.length) {
        const arrows = `${state.scrollOffset > 0 ? "\u2191" : ""}${state.scrollOffset + available < block.lines.length ? "\u2193" : ""}`;
        add(theme.fg("dim", `  ${arrows} scroll`));
      }
      lines.push("");
      add(footerHints(width));
    }

    add(theme.fg("accent", theme.bold("\u2500".repeat(width))));
    cachedLines = lines;
    return lines;
  }

  function optionMarker(selected: boolean): string {
    if (questionIndex >= 0) {
      const q = questions[questionIndex];
      if (q?.multi) return selected ? "\u2611" : "\u2610";
    }
    return selected ? "\u25c9" : "\u25cb";
  }

  function footerHints(width: number): string {
    const segments: { text: string; order: number; rank: number }[] = [];
    const add = (text: string, order: number, rank: number) => {
      segments.push({ text, order, rank });
    };
    add("\u2191\u2193 move", 0, 6);
    add("Enter select", 1, 2);
    if (questions[questionIndex]?.multi) add("Space toggle", 2, 3);
    if (questions.length > 1) add("Tab next \u00b7 \u2190 prev", 3, 4);
    add("n note", 4, 5);
    add("Esc cancel", 5, 1);
    if (timeoutMs > 0) {
      const remaining = Math.max(0, Math.ceil((timeoutMs - (clock.now() - lastActivity)) / 1000));
      add(`\u23f1 ${remaining}s`, 6, 0);
    }

    const separator = " \u00b7 ";
    const budget = Math.max(0, width - 2);
    const kept: typeof segments = [];
    let used = 0;
    for (const segment of [...segments].sort((a, b) => a.rank - b.rank)) {
      const cost = segment.text.length + (kept.length === 0 ? 0 : separator.length);
      if (used + cost > budget) continue;
      kept.push(segment);
      used += cost;
    }
    const text = kept
      .sort((a, b) => a.order - b.order)
      .map((segment) => segment.text)
      .join(separator);
    return `  ${theme.fg("dim", text)}`;
  }

  function optionBlock(
    state: PerQuestionState,
    inner: number,
  ): { lines: string[]; starts: number[] } {
    const width = inner + 4;
    const rows = rowsFor(questionIndex);
    const lines: string[] = [];
    const starts: number[] = [];
    const addRow = (row: DialogRow) => {
      starts.push(lines.length);
      const selected = rowChecked(state, row);
      const isCursor = rows[state.cursor] === row;
      const cursor = isCursor ? theme.fg("accent", " \u276f ") : "   ";
      const isOther = row.kind === "other";
      const glyph = isOther ? "\u270e" : optionMarker(selected);
      const styledGlyph =
        isOther && state.customInput !== undefined
          ? theme.fg("success", glyph)
          : theme.fg("dim", glyph);
      const prefix = `${cursor}${styledGlyph} `;
      const prefixWidth = visibleWidth(prefix);
      const labelColor = isCursor ? "accent" : selected ? "toolOutput" : "text";
      let labelText = row.label;
      if (row.kind === "option" && row.recommended && !row.label.endsWith(RECOMMENDED_SUFFIX)) {
        labelText += " (Recommended)";
      }
      if (row.kind === "option" && state.note && state.noteRowKey === rowKey(row)) {
        labelText += " \u270e note";
      }
      const available = Math.max(1, width - prefixWidth);
      const wrapped = wordWrap(labelText, available);
      lines.push(truncateToWidth(`${prefix}${theme.fg(labelColor, wrapped[0] ?? "")}`, width));
      const indent = " ".repeat(prefixWidth);
      for (const extra of wrapped.slice(1)) {
        lines.push(truncateToWidth(`${indent}${theme.fg(labelColor, extra)}`, width));
      }

      if (row.kind === "option") {
        const descriptionWidth = descriptionBudget(width);
        if (row.description?.trim()) {
          const wrappedDescription = wordWrap(
            sanitizeForDisplay(row.description.trim()),
            descriptionWidth,
          );
          const shown = wrappedDescription.slice(0, MAX_DESC_ROWS);
          for (const line of shown) {
            lines.push(
              `${DESCRIPTION_GUTTER}${isCursor ? theme.fg("muted", line) : theme.fg("dim", line)}`,
            );
          }
        }
      } else if (row.kind === "other" && state.customInput !== undefined) {
        const customPreview = sanitizeForDisplay(state.customInput).replace(/\s+/g, " ").trim();
        if (customPreview) {
          lines.push(
            theme.fg(
              "muted",
              `${DESCRIPTION_GUTTER}${truncateToWidth(customPreview, descriptionBudget(width))}`,
            ),
          );
        }
      }
    };

    rows.forEach(addRow);
    return { lines, starts };
  }

  startTimer();
  signal?.addEventListener("abort", onAbort, { once: true });

  return {
    render,
    handleInput,
    invalidate: () => {
      cachedLines = undefined;
    },
    dispose: () => {
      stopTimer();
      signal?.removeEventListener("abort", onAbort);
    },
  };
}
