import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Input,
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

interface TabToken {
  text: string;
  current: boolean;
}

const SUBMIT_TAB_LABEL = "Submit";
const QUESTIONS_LABEL = "Questions";
const TAB_LABEL_MAX_WIDTH = 24;

const DESCRIPTION_GUTTER = "     ";

function descriptionBudget(width: number): number {
  return Math.max(1, width - DESCRIPTION_GUTTER.length);
}
const MAX_DESC_ROWS = 2;
const MAX_QUESTION_ROWS = 4;

interface ComponentOptions {
  tui: TUI;
  theme: Theme;
  signal?: AbortSignal;
  done: (result: DialogResult | null) => void;
}

export function componentFor(
  questions: CanonicalQuestion[],
  options: ComponentOptions,
): Component & { dispose(): void } {
  const { theme, tui, done, signal } = options;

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
  let mode: "options" | "editor" | "custom" = "options";
  let editorTitle = "";
  let finished = false;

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
  const customInput = new Input({
    prompt: "",
    placeholder: "Type your own answer",
    placeholderStyle: (text: string) => theme.fg("dim", text),
  });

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
    if (questionIndex < lastNavigableIndex()) {
      questionIndex += 1;
      tui.requestRender();
      return;
    }
    finish();
  }

  function finishCancel(): void {
    if (finished) return;
    signal?.removeEventListener("abort", onAbort);
    done(null);
  }

  function finish(): void {
    if (finished) return;
    signal?.removeEventListener("abort", onAbort);
    done(buildResult());
  }

  const onAbort = () => finishCancel();

  const isReviewPage = (): boolean => questions.length > 1 && questionIndex === questions.length;

  function lastNavigableIndex(): number {
    return questions.length > 1 ? questions.length : questions.length - 1;
  }

  function reviewSelectionText(index: number): string {
    const question = questions[index];
    const state = states[index];
    if (!question || !state) return "(no answer)";
    if (state.customInput !== undefined) {
      const preview = state.customInput.replace(/\s+/g, " ").trim();
      return preview ? `✎ ${preview}` : "(no answer)";
    }
    if (state.selected.size > 0) {
      const labels = question.options
        .filter((option) => state.selected.has(option.value))
        .map((option) => option.label);
      return labels.length > 0 ? labels.join(", ") : "(no answer)";
    }
    return "(no answer)";
  }

  function reviewPageLines(inner: number): string[] {
    const lines: string[] = [];
    questions.forEach((question, index) => {
      const answered = questionAnswered(index);
      const marker = answered ? "\u25c9" : "\u25cb";
      const label = question.header?.trim() || question.question;
      const choice = reviewSelectionText(index);
      const styledMarker = answered ? theme.fg("accent", marker) : theme.fg("dim", marker);
      const styledLabel = theme.fg(answered ? "text" : "muted", label);
      lines.push(`  ${styledMarker} ${styledLabel}`);
      lines.push(`    ${theme.fg("accent", choice)}`);
    });
    lines.push("");
    lines.push(
      `  ${theme.fg("text", "Enter")} ${theme.fg("dim", "to submit · ← to change an answer")}`,
    );
    return lines.map((line) => truncateToWidth(line, inner + 4));
  }

  function questionAnswered(index: number): boolean {
    const state = states[index];
    if (!state) return false;
    return state.selected.size > 0 || state.customInput !== undefined || state.note !== undefined;
  }

  function tabLabels(): string[] {
    return questions.map((question, index) =>
      truncateToWidth(
        sanitizeForDisplay(question.header ?? `Field ${index + 1}`),
        TAB_LABEL_MAX_WIDTH,
      ),
    );
  }

  function styledTab(labels: string[], index: number, shown: string): string {
    const isSubmit = index === labels.length;
    const answered = !isSubmit && questionAnswered(index);
    const text = answered ? `${shown}\u2713` : shown;
    const active = isSubmit ? questionIndex === questions.length : index === questionIndex;
    return active ? theme.fg("accent", theme.bold(text)) : theme.fg("dim", text);
  }

  function labeledStrip(labels: string[], shown: (label: string, index: number) => string): string {
    return labels
      .map((label, index) => styledTab(labels, index, shown(label, index)))
      .concat(styledTab(labels, labels.length, SUBMIT_TAB_LABEL))
      .join("   ");
  }

  function tabStrip(width: number): string {
    const indent = "  ";
    const budget = Math.max(1, width - 4);
    const labels = tabLabels();
    const full = labeledStrip(labels, (label) => label);
    if (visibleWidth(full) <= budget) return `${indent}${full}`;

    const isSubmit = (index: number) => index === labels.length;
    const longest = Math.max(...labels.map((label) => label.length), SUBMIT_TAB_LABEL.length);
    for (let allowance = longest; allowance >= 2; allowance--) {
      const candidate = labeledStrip(labels, (label, index) =>
        isSubmit(index) ? label : truncateToWidth(label, allowance),
      );
      if (visibleWidth(candidate) <= budget) {
        return `${indent}${candidate}`;
      }
    }
    return collapsedStrip(budget);
  }

  function collapsedStrip(budget: number): string {
    const tabs: TabToken[] = questions.map((_question, index) => ({
      text: `${index + 1}${questionAnswered(index) ? "\u2713" : ""}`,
      current: index === questionIndex,
    }));
    const joinTabs = (list: TabToken[]): string =>
      list
        .map((tab) =>
          tab.current ? theme.fg("accent", theme.bold(tab.text)) : theme.fg("dim", tab.text),
        )
        .join("   ");
    const widthOf = (list: TabToken[]) =>
      list.reduce((sum, tab, index) => sum + visibleWidth(tab.text) + (index === 0 ? 0 : 1), 0);
    if (widthOf(tabs) <= budget) return `  ${joinTabs(tabs)}`;

    const ellipsis = (): TabToken => ({ text: "\u2026", current: false });
    const windowStart = Math.max(0, questionIndex - 1);
    const windowEnd = Math.min(questions.length, questionIndex + 2);
    const parts: TabToken[] = [];
    const firstTab = tabs[0];
    if (windowStart > 0 && firstTab) parts.push(firstTab);
    if (windowStart > 1) parts.push(ellipsis());
    parts.push(...tabs.slice(windowStart, windowEnd));
    if (windowEnd < questions.length - 1) parts.push(ellipsis());
    const lastTab = tabs[tabs.length - 1];
    if (windowEnd < questions.length && lastTab) parts.push(lastTab);
    if (widthOf(parts) <= budget) return `  ${joinTabs(parts)}`;

    const current = tabs[questionIndex];
    return `  ${theme.fg("accent", theme.bold(current?.text ?? ""))} / ${questions.length}`;
  }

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
      const answered = questionAnswered(index);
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
      };
      if (question.header) item.header = question.header;
      if (question.recommended !== undefined) item.recommended = question.recommended;
      return item;
    });
    return { results };
  }

  function openEditor(target: "custom" | "note", row: DialogRow): void {
    const question = questions[questionIndex];
    const state = states[questionIndex];
    if (!question || !state) return;
    if (target === "custom") {
      mode = "custom";
      customInput.focused = true;
      customInput.setValue(state.customInput ?? "");
      refresh();
      return;
    }
    mode = "editor";
    const isReedit = state.noteRowKey === rowKey(row);
    editorTitle = `Note for ${row.kind === "option" ? row.label : "custom answer"}`;
    editor.setText(isReedit && state.note !== undefined ? state.note : "");
    editor.onSubmit = (value: string) => {
      mode = "options";
      const trimmed = value.trim();
      if (trimmed) {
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
    tui.requestRender();
  }

  function deactivateInput(): void {
    const state = states[questionIndex];
    const draft = customInput.getValue().trim();
    if (state && draft) state.customInput = draft;
    customInput.focused = false;
    customInput.setValue(state?.customInput ?? "");
  }

  function leaveInput(): void {
    deactivateInput();
    mode = "options";
  }

  function navigate(direction: 1 | -1): void {
    const faceCount = lastNavigableIndex() + 1;
    questionIndex = (questionIndex + direction + faceCount) % faceCount;
    refresh();
  }

  function moveCursor(delta: 1 | -1): void {
    const state = states[questionIndex];
    if (!state) return;
    const rowCount = rowsFor(questionIndex).length;
    state.cursor = Math.min(Math.max(0, state.cursor + delta), Math.max(0, rowCount - 1));
    refresh();
  }

  function handleInput(data: string): void {
    if (finished) return;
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

    if (mode === "custom") {
      if (matchesKey(data, Key.escape)) {
        leaveEditor();
        return;
      }
      const isEnter = matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === "\n";
      if (isEnter) {
        const value = customInput.getValue().trim();
        const state = states[questionIndex];
        if (state && value) {
          state.customInput = value;
          state.selected.clear();
          leaveEditor();
          advance();
          return;
        }
        leaveEditor();
        return;
      }
      // Navigation keys always leave the input; the draft is kept, never committed.
      if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
        leaveInput();
        navigate(1);
        return;
      }
      if (matchesKey(data, Key.left)) {
        leaveInput();
        navigate(-1);
        return;
      }
      if (matchesKey(data, Key.up)) {
        leaveInput();
        moveCursor(-1);
        return;
      }
      if (matchesKey(data, Key.down)) {
        leaveInput();
        moveCursor(1);
        return;
      }
      customInput.handleInput(data);
      refresh();
      return;
    }

    if (isReviewPage()) {
      if (matchesKey(data, Key.escape)) {
        finishCancel();
        return;
      }
      const isEnter = matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === "\n";
      if (isEnter) {
        finish();
        return;
      }
      if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
        questionIndex = 0; // loop past Submit to the first question
        refresh();
        return;
      }
      if (matchesKey(data, Key.left)) {
        questionIndex -= 1;
        refresh();
        return;
      }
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
      navigate(1);
      return;
    }
    if (matchesKey(data, Key.left)) {
      navigate(-1);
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

    // Any printable character other than the note shortcut starts the input.
    const isNoteShortcut = data === "n" || data === "N";
    const isTypingKey =
      data.length === 1 &&
      data >= " " &&
      data !== "\u001b" &&
      !(data === " " && question.multi) &&
      !isNoteShortcut;
    if (row.kind === "other" && isTypingKey) {
      openEditor("custom", row);
      customInput.handleInput(data);
      refresh();
      return;
    }

    if (isNoteShortcut) {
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
    if (cachedLines !== undefined && cachedWidth === width && cachedHeight === terminalRows) {
      return cachedLines;
    }
    cachedWidth = width;
    cachedHeight = terminalRows;
    const inner = Math.max(1, width - 4);
    const lines: string[] = [];
    const add = (text: string) => lines.push(truncateToWidth(text, width));

    add(theme.fg("accent", theme.bold("\u2500".repeat(width))));

    if (questions.length > 1) {
      add(`  ${theme.fg("dim", QUESTIONS_LABEL)}`);
      lines.push("");
    }

    const question = isReviewPage() ? undefined : questions[questionIndex];
    const state = isReviewPage() ? undefined : states[questionIndex];

    // Without model-provided headers the strip cannot name tabs, so it degrades
    // to a single dim progress line instead.
    let stripNamesAllQuestions = false;
    if (questions.length > 1) {
      stripNamesAllQuestions = questions.every((q) => q.header?.trim() !== undefined);
      if (stripNamesAllQuestions) {
        add(tabStrip(width));
      } else {
        const completed = questions.filter((_q, index) => questionAnswered(index)).length;
        add(
          theme.fg(
            "dim",
            `  Field ${Math.min(questionIndex + 1, questions.length)} of ${questions.length} · ${completed}/${questions.length} completed`,
          ),
        );
      }
      lines.push("");
    }
    if (isReviewPage()) {
      lines.push("");
      for (const line of reviewPageLines(inner)) add(line);
      add(theme.fg("accent", theme.bold("\u2500".repeat(width))));
      cachedLines = lines;
      return lines;
    }
    if (question?.header && !stripNamesAllQuestions) {
      add(theme.fg("muted", `  ${question.header}`));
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
    const segments: { key: string; action: string; order: number; rank: number }[] = [];
    const add = (key: string, action: string, order: number, rank: number) => {
      segments.push({ key, action, order, rank });
    };
    add("\u21c6", "tab", 0, 6);
    add("enter", "confirm", 1, 2);
    if (mode !== "custom") {
      add("\u2191\u2193", "select", 2, 7);
      if (questions[questionIndex]?.multi) add("space", "toggle", 3, 3);
      add("n", "note", 4, 5);
    }
    add("esc", mode === "custom" ? "close" : "dismiss", 5, 1);

    const separator = " · ";
    const budget = Math.max(0, width - 2);
    const kept: typeof segments = [];
    let used = 0;
    for (const segment of [...segments].sort((a, b) => a.rank - b.rank)) {
      const cost =
        segment.key.length + segment.action.length + 1 + (kept.length === 0 ? 0 : separator.length);
      if (used + cost > budget) continue;
      kept.push(segment);
      used += cost;
    }
    const text = kept
      .sort((a, b) => a.order - b.order)
      .map((segment) => `${theme.fg("text", segment.key)} ${theme.fg("dim", segment.action)}`)
      .join(theme.fg("dim", separator));
    return `  ${text}`;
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
      const isOther = row.kind === "other";
      const cursor = isCursor ? theme.fg("accent", " \u276f ") : "   ";
      const glyph = isOther ? "\u270e" : optionMarker(selected);
      const styledGlyph =
        isOther && state.customInput !== undefined
          ? theme.fg("success", glyph)
          : theme.fg("dim", glyph);
      const prefix = `${cursor}${styledGlyph} `;
      const prefixWidth = visibleWidth(prefix);
      if (isOther && mode === "custom" && isCursor) {
        // The row itself is the input: dim placeholder / bright typed text on this line.
        for (const line of customInput.render(Math.max(1, width - prefixWidth))) {
          lines.push(truncateToWidth(`${prefix}${line}`, width));
        }
        return;
      }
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

  signal?.addEventListener("abort", onAbort, { once: true });

  return {
    render,
    handleInput,
    invalidate: () => {
      cachedLines = undefined;
    },
    dispose: () => {
      signal?.removeEventListener("abort", onAbort);
    },
  };
}
