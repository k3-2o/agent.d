import type { Theme } from '@earendil-works/pi-coding-agent';
import {
	Editor,
	matchesKey,
	type EditorTheme,
	Key,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
} from '@earendil-works/pi-tui';
import { wrapChars, wrapLines } from './text-layout';
import type { CanonicalQuestion, DialogResult, ResultItem } from './types';
import { OTHER_LABEL, displayOptionLabels, sanitizeForDisplay } from './normalize';

interface PerQuestionState {
	selected: Set<number>;
	customInput?: string;
	cursor: number;
	scrollOffset: number;
}

interface RowOption {
	kind: 'option';
	index: number;
	label: string;
	description?: string;
}

interface RowOther {
	kind: 'other';
	label: string;
}

type DialogRow = RowOption | RowOther;

const ELLIPSIS: TabToken = { text: '\u2026', current: false };

interface TabToken {
	text: string;
	current: boolean;
}

const SUBMIT_TAB_LABEL = 'Submit';
const QUESTIONS_LABEL = 'Questions';
const QUESTION_LABEL = 'Question';
const TAB_LABEL_MAX_WIDTH = 24;

const DESCRIPTION_GUTTER = '     ';

export const MAX_CUSTOM_ROWS = 5;

function isCtrlCPress(data: string): boolean {
	return data === '\u0003' || data === '\u001b[99;5u';
}

function currentTerminalRows(): number {
	return process.stdout.rows ?? 40;
}

function descriptionBudget(width: number): number {
	return Math.max(1, width - DESCRIPTION_GUTTER.length);
}

function atVisualEdge(editor: Editor, width: number, edge: 'first' | 'last'): boolean {
	const cursor = editor.getCursor();
	const lines = editor.getLines();
	if (edge === 'first') {
		if (cursor.line !== 0) return false;
		const chunks = wrapChars(lines[0] ?? '', width);
		return cursor.col <= (chunks[0]?.text.length ?? 0);
	}
	if (cursor.line !== lines.length - 1) return false;
	const chunks = wrapChars(lines[lines.length - 1] ?? '', width);
	return chunks.length <= 1 || cursor.col >= (chunks[chunks.length - 1]!.start ?? 0);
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
		const recommended =
			typeof question.recommended === 'number' && Number.isInteger(question.recommended) ? question.recommended : -1;
		const lastOption = Math.max(0, question.options.length - 1);
		return {
			selected: new Set<number>(),
			cursor: Math.min(Math.max(recommended, 0), lastOption),
			scrollOffset: 0,
		};
	});

	let questionIndex = 0;
	let mode: 'options' | 'custom' = 'options';

	const editorTheme: EditorTheme = {
		borderColor: (text: string) => theme.fg('dim', text),
		selectList: {
			selectedPrefix: (text: string) => theme.fg('accent', text),
			selectedText: (text: string) => theme.fg('text', text),
			description: (text: string) => theme.fg('dim', text),
			scrollInfo: (text: string) => theme.fg('dim', text),
			noMatch: (text: string) => theme.fg('dim', text),
		},
	};

	// Pin the focused window to the unfocused cap: both show MAX_CUSTOM_ROWS.
	const editorRows = MAX_CUSTOM_ROWS;
	const editorTui = {
		requestRender: (force?: boolean) => tui.requestRender(force),
		terminal: { rows: editorRows },
	} as unknown as TUI;

	const customEditor = new Editor(editorTui, editorTheme);

	function rowsFor(index: number): DialogRow[] {
		const question = questions[index];
		if (!question) return [];
		const display = displayOptionLabels(question.options, question.recommended);
		const rows: DialogRow[] = question.options.map((option, i) => ({
			kind: 'option',
			index: i,
			label: display[i] ?? sanitizeForDisplay(option.label),
			description: option.description,
		}));
		rows.push({ kind: 'other', label: OTHER_LABEL });
		return rows;
	}

	function rowChecked(state: PerQuestionState, row: DialogRow): boolean {
		if (row.kind === 'other') return state.customInput !== undefined;
		if (row.kind === 'option') return state.selected.has(row.index);
		return false;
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
		signal?.removeEventListener('abort', onAbort);
		done(null);
	}

	function finish(): void {
		signal?.removeEventListener('abort', onAbort);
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
		if (!question || !state) return '(no answer)';
		if (state.customInput !== undefined) {
			const preview = state.customInput.replace(/\s+/g, ' ').trim();
			return preview ? `✎ ${preview}` : '(no answer)';
		}
		if (state.selected.size > 0) {
			const labels = question.options
				.filter((_, optionIndex) => state.selected.has(optionIndex))
				.map((option) => option.label);
			return labels.length > 0 ? labels.join(', ') : '(no answer)';
		}
		return '(no answer)';
	}

	function reviewPageLines(inner: number): string[] {
		const lines: string[] = [];
		questions.forEach((question, index) => {
			const answered = questionAnswered(index);
			const marker = answered ? '\u25c9' : '\u25cb';
			const label = question.header?.trim() || question.question;
			const choice = reviewSelectionText(index);
			const styledMarker = answered ? theme.fg('accent', marker) : theme.fg('dim', marker);
			const styledLabel = theme.fg(answered ? 'text' : 'muted', label);
			lines.push(`  ${styledMarker} ${styledLabel}`);
			lines.push(`    ${theme.fg('accent', choice)}`);
		});
		lines.push('');
		lines.push(
			`  ${theme.fg('text', 'Enter')} ${theme.fg('dim', 'to submit · ')}${theme.fg('text', '\u2190')} ${theme.fg('dim', 'to change an answer')}`,
		);
		return lines.map((line) => truncateToWidth(line, inner + 4));
	}

	function questionAnswered(index: number): boolean {
		const state = states[index];
		if (!state) return false;
		return state.selected.size > 0 || state.customInput !== undefined;
	}

	function tabLabels(): string[] {
		return questions.map((question) => truncateToWidth(sanitizeForDisplay(question.header ?? ''), TAB_LABEL_MAX_WIDTH));
	}

	function styledTab(labels: string[], index: number, shown: string): string {
		const isSubmit = index === labels.length;
		const answered = !isSubmit && questionAnswered(index);
		const text = answered ? `${shown}\u2713` : shown;
		const active = isSubmit ? questionIndex === questions.length : index === questionIndex;
		return active ? theme.fg('accent', theme.bold(text)) : theme.fg('dim', text);
	}

	function labeledStrip(labels: string[], shown: (label: string, index: number) => string): string {
		return labels
			.map((label, index) => styledTab(labels, index, shown(label, index)))
			.concat(styledTab(labels, labels.length, SUBMIT_TAB_LABEL))
			.join('   ');
	}

	function tabStrip(width: number): string {
		const indent = '  ';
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
			text: `${index + 1}${questionAnswered(index) ? '\u2713' : ''}`,
			current: index === questionIndex,
		}));
		const joinTabs = (list: TabToken[]): string =>
			list
				.map((tab) => (tab.current ? theme.fg('accent', theme.bold(tab.text)) : theme.fg('dim', tab.text)))
				.join('   ');
		const widthOf = (list: TabToken[]) =>
			list.reduce((sum, tab, index) => sum + visibleWidth(tab.text) + (index === 0 ? 0 : 1), 0);
		if (widthOf(tabs) <= budget) return `  ${joinTabs(tabs)}`;

		const windowStart = Math.max(0, questionIndex - 1);
		const windowEnd = Math.min(questions.length, questionIndex + 2);
		const parts: TabToken[] = [];
		const firstTab = tabs[0];
		if (windowStart > 0 && firstTab) parts.push(firstTab);
		if (windowStart > 1) parts.push(ELLIPSIS);
		parts.push(...tabs.slice(windowStart, windowEnd));
		if (windowEnd < questions.length - 1) parts.push(ELLIPSIS);
		const lastTab = tabs[tabs.length - 1];
		if (windowEnd < questions.length && lastTab) parts.push(lastTab);
		if (widthOf(parts) <= budget) return `  ${joinTabs(parts)}`;

		const current = tabs[questionIndex];
		return `  ${theme.fg('accent', theme.bold(current?.text ?? ''))} / ${questions.length}`;
	}

	function buildResult(): DialogResult {
		const results: ResultItem[] = questions.map((question, index) => {
			const state = states[index];
			const selectedLabels: string[] = question.options
				.filter((_, optionIndex) => state?.selected.has(optionIndex))
				.map((option) => option.label);
			const answered = questionAnswered(index);
			const item: ResultItem = {
				id: question.id,
				question: question.question,
				options: question.options.map((option) => ({
					label: option.label,
					...(option.description ? { description: option.description } : {}),
				})),
				multi: question.multi,
				selectedLabels,
				customInput: state?.customInput,
				...(!answered ? { unanswered: true } : {}),
			};
			if (question.recommended !== undefined) item.recommended = question.recommended;
			return item;
		});
		return { results };
	}

	function openCustomInput(): void {
		const state = states[questionIndex];
		if (!state) return;
		mode = 'custom';
		customEditor.focused = true;
		customEditor.setText(state.customInput ?? '');
		refresh();
	}

	function commitCustomAnswer(): void {
		const state = states[questionIndex];
		const value = customEditor.getText().trim();
		if (state && value) {
			state.customInput = value;
			state.selected.clear();
			leaveInput();
			advance();
			return;
		}
		leaveInput();
	}

	function clearCustomAnswer(): void {
		customEditor.setText('');
		const state = states[questionIndex];
		if (state) state.customInput = undefined;
		refresh();
	}

	function leaveInput(): void {
		const state = states[questionIndex];
		const draft = customEditor.getText().trim();
		if (state && draft) state.customInput = draft;
		customEditor.focused = false;
		customEditor.setText(state?.customInput ?? '');
		mode = 'options';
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
		state.cursor = (state.cursor + delta + rowCount) % rowCount;
		refresh();
	}

	function handleInput(data: string): void {
		if (mode === 'custom') {
			handleCustomMode(data);
			return;
		}
		if (isReviewPage()) {
			handleReviewMode(data);
			return;
		}
		handleOptionsMode(data);
	}

	function handleCustomMode(data: string): void {
		if (isCtrlCPress(data)) {
			clearCustomAnswer();
			return;
		}
		if (matchesKey(data, Key.escape)) {
			leaveInput();
			return;
		}
		// \n stays newline even though matchesKey claims it as enter.
		const isEnter = data !== '\n' && (matchesKey(data, Key.enter) || matchesKey(data, Key.return));
		if (isEnter) {
			commitCustomAnswer();
			return;
		}
		// Draft is kept, never committed.
		if (matchesKey(data, Key.tab)) {
			leaveInput();
			navigate(1);
			return;
		}
		if (matchesKey(data, Key.up)) {
			if (atVisualEdge(customEditor, customContentWidth, 'first')) {
				leaveInput();
				moveCursor(-1);
				return;
			}
			customEditor.handleInput(data);
			refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			if (atVisualEdge(customEditor, customContentWidth, 'last')) {
				leaveInput();
				moveCursor(1);
				return;
			}
			customEditor.handleInput(data);
			refresh();
			return;
		}
		if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
			const state = states[questionIndex];
			if (state) {
				const delta = matchesKey(data, Key.pageUp) ? -8 : 8;
				state.scrollOffset = Math.max(0, state.scrollOffset + delta);
			}
			refresh();
			return;
		}
		customEditor.handleInput(data);
		refresh();
	}

	function handleReviewMode(data: string): void {
		if (matchesKey(data, Key.escape)) {
			finishCancel();
			return;
		}
		const isEnter = matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === '\n';
		if (isEnter) {
			finish();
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
	}

	function handleOptionsMode(data: string): void {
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
			moveCursor(-1);
			return;
		}
		if (matchesKey(data, Key.down)) {
			moveCursor(1);
			return;
		}

		if (data === ' ' && question.multi) {
			const toggleRow = rows[state.cursor];
			if (toggleRow?.kind !== 'option') return;
			if (state.selected.has(toggleRow.index)) state.selected.delete(toggleRow.index);
			else state.selected.add(toggleRow.index);
			state.customInput = undefined;
			refresh();
			return;
		}

		const row = rows[state.cursor];
		if (!row) return;

		const isPaste = data.includes('\u001b[200~');
		const isTypingKey =
			isPaste || (data.length === 1 && data >= ' ' && data !== '\u001b' && !(data === ' ' && question.multi));
		if (row.kind === 'other' && isTypingKey) {
			openCustomInput();
			customEditor.handleInput(data);
			refresh();
			return;
		}

		const isEnter = matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === '\n';
		if (!isEnter) return;

		if (row.kind === 'other') {
			openCustomInput();
			return;
		}
		const option = question.options[row.index];
		if (!option) return;
		if (question.multi) {
			state.selected.add(row.index);
		} else {
			state.selected = new Set([row.index]);
		}
		state.customInput = undefined;
		advance();
	}

	function refresh(): void {
		tui.requestRender();
	}

	let customContentWidth = 75;

	function render(width: number): string[] {
		const terminalRows = currentTerminalRows();
		const inner = Math.max(1, width - 4);
		const lines: string[] = [];
		const add = (text: string) => lines.push(truncateToWidth(text, width));

		add(theme.fg('accent', theme.bold('\u2500'.repeat(width))));
		add(`  ${theme.fg('dim', questions.length > 1 ? QUESTIONS_LABEL : QUESTION_LABEL)}`);
		lines.push('');

		if (questions.length > 1) {
			add(navigationLine());
			lines.push('');
		}
		if (isReviewPage()) {
			addReviewFace();
		} else {
			addQuestionFace();
		}
		return lines;

		function navigationLine(): string {
			if (tabsAreNamed()) return tabStrip(width);
			const completed = questions.filter((_question, index) => questionAnswered(index)).length;
			return theme.fg(
				'dim',
				`  Field ${Math.min(questionIndex + 1, questions.length)} of ${questions.length} · ${completed}/${questions.length} completed`,
			);
		}

		function addReviewFace(): void {
			lines.push('');
			for (const line of reviewPageLines(inner)) add(line);
			add(theme.fg('accent', theme.bold('\u2500'.repeat(width))));
		}

		function addQuestionFace(): void {
			const question = questions[questionIndex];
			const state = states[questionIndex];
			if (question?.header && !tabsAreNamed()) {
				add(theme.fg('muted', `  ${question.header}`));
			}
			if (question) {
				const wrapped = wrapLines(sanitizeForDisplay(question.question), inner).slice(0, MAX_QUESTION_ROWS);
				for (const line of wrapped) add(`  ${theme.fg('text', line)}`);
				lines.push('');
			}
			if (question && state) {
				addOptionBlock(state);
			}
			add(theme.fg('accent', theme.bold('\u2500'.repeat(width))));
		}

		function addOptionBlock(state: PerQuestionState): void {
			const block = optionBlock(state, inner);
			if (mode === 'custom') {
				for (const line of block.lines) add(line);
			} else {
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
				state.scrollOffset = Math.min(Math.max(0, block.lines.length - available), state.scrollOffset);
				for (const line of block.lines.slice(state.scrollOffset, state.scrollOffset + available)) {
					add(line);
				}
				if (state.scrollOffset > 0 || state.scrollOffset + available < block.lines.length) {
					const arrows = `${state.scrollOffset > 0 ? '\u2191' : ''}${state.scrollOffset + available < block.lines.length ? '\u2193' : ''}`;
					add(theme.fg('dim', `  ${arrows} scroll`));
				}
			}
			lines.push('');
			add(footerHints(width));
		}
	}

	function tabsAreNamed(): boolean {
		return questions.length > 1 && questions.every((question) => question.header?.trim() !== undefined);
	}

	function optionMarker(selected: boolean): string {
		if (questions[questionIndex]?.multi) return selected ? '\u2611' : '\u2610';
		return selected ? '\u25c9' : '\u25cb';
	}

	function footerHints(width: number): string {
		const segments: { key: string; action: string; order: number; rank: number }[] = [];
		const add = (key: string, action: string, order: number, rank: number) => {
			segments.push({ key, action, order, rank });
		};
		add('\u21c6', 'tab', 0, 6);
		add('enter', 'confirm', 1, 2);
		if (mode === 'custom') add('shift+enter', 'newline', 2, 5);
		if (mode !== 'custom') {
			add('\u2191\u2193', 'select', 2, 7);
			if (questions[questionIndex]?.multi) add('space', 'toggle', 3, 3);
		}
		add('esc', mode === 'custom' ? 'close' : 'dismiss', 5, 1);

		const separator = ' · ';
		const budget = Math.max(0, width - 2);
		const kept: typeof segments = [];
		let used = 0;
		for (const segment of segments.toSorted((a, b) => a.rank - b.rank)) {
			const cost = segment.key.length + segment.action.length + 1 + (kept.length === 0 ? 0 : separator.length);
			if (used + cost > budget) continue;
			kept.push(segment);
			used += cost;
		}
		const text = kept
			.toSorted((a, b) => a.order - b.order)
			.map((segment) => `${theme.fg('text', segment.key)} ${theme.fg('dim', segment.action)}`)
			.join(theme.fg('dim', separator));
		return `  ${text}`;
	}

	function optionBlock(state: PerQuestionState, inner: number): { lines: string[]; starts: number[] } {
		const width = inner + 4;
		const rows = rowsFor(questionIndex);
		const lines: string[] = [];
		const starts: number[] = [];
		const addRow = (row: DialogRow) => {
			starts.push(lines.length);
			const selected = rowChecked(state, row);
			const isCursor = rows[state.cursor] === row;
			const isOther = row.kind === 'other';
			const cursor = isCursor ? theme.fg('accent', ' \u276f ') : '   ';
			const glyph = isOther ? '\u270e' : optionMarker(selected);
			const styledGlyph =
				isOther && state.customInput !== undefined ? theme.fg('success', glyph) : theme.fg('dim', glyph);
			const prefix = `${cursor}${styledGlyph} `;
			const prefixWidth = visibleWidth(prefix);
			const committed = isOther && state.customInput !== undefined ? state.customInput : '';
			if (isOther && mode === 'custom' && isCursor) {
				const contentWidth = Math.max(1, width - prefixWidth);
				customContentWidth = contentWidth;
				const rendered = customEditor.render(contentWidth);
				const continuationIndent = ' '.repeat(prefixWidth);
				rendered.slice(1, -1).forEach((line, lineIndex) => {
					lines.push(`${lineIndex === 0 ? prefix : continuationIndent}${line.trimEnd()}`);
				});
				const hiddenAbove = rendered[0]?.includes('\u2191') ?? false;
				const hiddenBelow = rendered[rendered.length - 1]?.includes('\u2193') ?? false;
				if (hiddenAbove || hiddenBelow) {
					const arrows = hiddenAbove && hiddenBelow ? '\u2191\u2193' : hiddenAbove ? '\u2191' : '\u2193';
					lines.push(truncateToWidth(`${theme.fg('dim', `  ${arrows} scroll`)}`, width));
				}
				return;
			}

			if (committed) {
				const available = Math.max(1, width - prefixWidth);
				const committedVisual = committed
					.split('\n')
					.flatMap((line) => wrapChars(line, available).map((chunk) => chunk.text));
				const shown = committedVisual.slice(0, MAX_CUSTOM_ROWS);
				const hidden = committedVisual.length - shown.length;
				const committedColor = isCursor ? 'accent' : selected ? 'toolOutput' : 'text';
				const committedIndent = ' '.repeat(prefixWidth);
				shown.forEach((line, lineIndex) => {
					lines.push(
						truncateToWidth(`${lineIndex === 0 ? prefix : committedIndent}${theme.fg(committedColor, line)}`, width),
					);
				});
				if (hidden > 0) {
					lines.push(truncateToWidth(`${committedIndent}${theme.fg('dim', `\u2026 ${hidden} more`)}`, width));
				}
				return;
			}

			const labelColor = isCursor ? 'accent' : selected ? 'toolOutput' : 'text';
			const labelText = row.label;
			const available = Math.max(1, width - prefixWidth);
			const wrapped = wrapLines(labelText, available);
			lines.push(truncateToWidth(`${prefix}${theme.fg(labelColor, wrapped[0] ?? '')}`, width));
			const indent = ' '.repeat(prefixWidth);
			for (const extra of wrapped.slice(1)) {
				lines.push(truncateToWidth(`${indent}${theme.fg(labelColor, extra)}`, width));
			}

			if (row.kind === 'option') {
				if (row.description?.trim()) {
					const wrappedDescription = wrapLines(sanitizeForDisplay(row.description.trim()), descriptionBudget(width));
					const shown = wrappedDescription.slice(0, MAX_DESC_ROWS);
					for (const line of shown) {
						lines.push(`${DESCRIPTION_GUTTER}${isCursor ? theme.fg('muted', line) : theme.fg('dim', line)}`);
					}
				}
			}
		};

		rows.forEach(addRow);
		return { lines, starts };
	}

	signal?.addEventListener('abort', onAbort, { once: true });

	return {
		render,
		handleInput,
		invalidate: () => {},
		dispose: () => {
			signal?.removeEventListener('abort', onAbort);
		},
	};
}
