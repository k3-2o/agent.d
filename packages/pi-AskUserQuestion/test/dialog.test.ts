import { describe, expect, test } from 'bun:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { componentFor, MAX_CUSTOM_ROWS } from '../src/dialog';
import { executeWith, plainTheme, send, textOf, type DialogComponent } from './helpers';

function single(option: unknown) {
	return {
		questions: [option],
	};
}

function join(lines: readonly string[]): string {
	return lines.join('\n');
}

function renderOf(questions: unknown[], width = 60) {
	const component = componentFor(questions as never, {
		tui: { requestRender: () => {} } as never,
		theme: plainTheme,
		done: () => {},
	});
	return {
		rows: component.render(width).map((line) => line.trimEnd()),
		dispose: () => component.dispose(),
	};
}

function question(multi: boolean) {
	return {
		id: 'q1',
		header: 'Q?',
		question: 'Q?',
		multi,
		options: [
			{ label: 'A', description: 'Embedded, no server to operate at all' },
			{ label: 'B', description: 'Needs a running server you operate' },
		],
	};
}

describe('dialog interactions', () => {
	test('Enter picks the recommended option even when it is not option 0', async () => {
		const res = await executeWith(
			single({
				id: 'a',
				header: 'DB?',
				question: 'DB?',
				options: [{ label: 'SQLite' }, { label: 'Postgres' }],
				recommended: 1,
			}),
			async (component) => {
				component.render(80);
				send(component, 'enter');
			},
		);
		expect(textOf(res)).toBe('User selected: Postgres');
		expect(res.details.results[0]?.selectedLabels).toEqual(['Postgres']);
		expect(Object.keys(res.details.results[0] ?? {})).not.toContain('selected');
		expect(Object.keys(res.details.results[0] ?? {})).not.toContain('header');
	});

	test('down then enter picks the second option', async () => {
		const res = await executeWith(
			single({
				id: 'a',
				header: 'DB?',
				question: 'DB?',
				options: [{ label: 'SQLite' }, { label: 'Postgres' }],
			}),
			async (component) => {
				component.render(80);
				send(component, 'down');
				send(component, 'enter');
			},
		);
		expect(textOf(res)).toBe('User selected: Postgres');
	});

	test('escape cancels the whole dialog', async () => {
		const res = await executeWith(
			single({
				id: 'a',
				header: 'DB?',
				question: 'DB?',
				options: [{ label: 'SQLite' }, { label: 'Postgres' }],
			}),
			async (component) => {
				component.render(80);
				send(component, 'esc');
			},
		);
		expect(res.details.cancelled).toBe(true);
		expect(textOf(res)).toContain('cancelled');
	});

	test('batched questions: review page shows answers, allows reselect, then submits', async () => {
		const res = await executeWith(
			{
				questions: [
					{
						id: 'q1',
						header: 'One',
						question: 'First',
						options: [{ label: 'One' }, { label: 'Two' }],
					},
					{
						id: 'q2',
						header: 'Two',
						question: 'Second',
						options: [{ label: 'X' }, { label: 'Y' }],
					},
				],
			},
			async (component) => {
				component.render(80);
				send(component, 'enter'); // answer q1, advances to q2
				send(component, 'enter'); // answer q2, advances to review
				send(component, 'left'); // back to q2 to reselect
				send(component, 'down');
				send(component, 'enter'); // re-answer q2, back to review
				send(component, 'enter'); // submit
			},
		);
		expect(res.details.results).toHaveLength(2);
		expect(textOf(res)).toBe('User answers:\nq1: One\nq2: Y');
	});

	test('tab strip shows header tabs, a Submit tab, and answered checkmarks', async () => {
		let first: readonly string[] = [];
		let afterAnswer: readonly string[] = [];
		let onLast: readonly string[] = [];
		const res = await executeWith(
			{
				questions: [
					{
						id: 'q1',
						header: 'Type of work',
						question: 'First',
						options: [{ label: 'One' }, { label: 'Two' }],
					},
					{
						id: 'q2',
						header: 'Starting point',
						question: 'Second',
						options: [{ label: 'X' }, { label: 'Y' }],
					},
					{
						id: 'q3',
						header: 'Timeline',
						question: 'Third',
						options: [{ label: 'M' }, { label: 'N' }],
					},
				],
			},
			async (component) => {
				first = component.render(80);
				send(component, 'enter'); // answer q1, advances to q2
				afterAnswer = component.render(80);
				send(component, 'enter'); // answer q2, advances to q3
				onLast = component.render(80); // on the last question
				send(component, 'enter'); // review page
				send(component, 'enter'); // submit
			},
		);
		expect(join(first)).toContain('Type of work');
		expect(join(first)).toContain('Starting point');
		expect(join(first)).toContain('Timeline');
		expect(join(first)).toContain('Submit');
		expect(join(afterAnswer)).toContain('Type of work\u2713');
		expect(join(onLast)).toContain('Starting point\u2713');
		expect(res.details.results).toHaveLength(3);
	});

	test('header tabs replace the muted header line instead of repeating it', async () => {
		let lines: readonly string[] = [];
		await executeWith(
			{
				questions: [
					{
						id: 'q1',
						header: 'Type of work',
						question: 'First',
						options: [{ label: 'One' }, { label: 'Two' }],
					},
					{
						id: 'q2',
						header: 'Starting point',
						question: 'Second',
						options: [{ label: 'X' }, { label: 'Y' }],
					},
				],
			},
			async (component) => {
				lines = component.render(80);
				send(component, 'enter');
				send(component, 'enter');
				send(component, 'enter'); // review page: submit
			},
		);
		const joined = lines.join('\n');
		expect(joined).toContain('Type of work');
		expect(joined.split('Type of work')).toHaveLength(2); // tab only, no muted repeat
	});

	test('headerless batches degrade to a dim progress line instead of tabs', async () => {
		let before: readonly string[] = [];
		let after: readonly string[] = [];
		const res = await executeWith(
			{
				questions: [
					{ id: 'q1', question: 'First', options: [{ label: 'One' }, { label: 'Two' }] },
					{ id: 'q2', question: 'Second', options: [{ label: 'X' }, { label: 'Y' }] },
				],
			},
			async (component) => {
				before = component.render(80);
				send(component, 'enter'); // answer q1
				after = component.render(80);
				send(component, 'enter'); // q2
				send(component, 'enter'); // submit
			},
		);
		expect(join(before)).toContain('Field 1 of 2 \u00b7 0/2 completed');
		expect(join(before)).not.toContain('Submit');
		expect(join(after)).toContain('Field 2 of 2 \u00b7 1/2 completed');
		expect(res.isError).toBeUndefined();
		expect(res.details.results).toHaveLength(2);
	});

	test('single asks without a header are accepted (no tabs to name)', async () => {
		const res = await executeWith(
			{
				questions: [{ id: 'q1', question: 'Solo', options: [{ label: 'One' }, { label: 'Two' }] }],
			},
			async (component) => {
				component.render(80);
				send(component, 'enter');
			},
		);
		expect(res.isError).toBeUndefined();
		expect(res.details.results[0]?.selectedLabels).toEqual(['One']);
	});
});

describe('dialog row and hint parity', () => {
	test('inactive tabs render with the dim token, active with accent+bold', () => {
		const colors: Array<{ color: string; text: string }> = [];
		const recordingTheme = {
			fg: (color: string, text: string) => {
				colors.push({ color, text });
				return text;
			},
			bold: (text: string) => text,
			bg: (_color: string, text: string) => text,
		} as never;
		const component = componentFor(
			[
				{
					id: 'q1',
					header: 'First',
					question: 'Q1?',
					multi: false,
					options: [{ label: 'A' }, { label: 'B' }],
				},
				{
					id: 'q2',
					header: 'Second',
					question: 'Q2?',
					multi: false,
					options: [{ label: 'X' }, { label: 'Y' }],
				},
			],
			{
				tui: { requestRender: () => {} } as never,
				theme: recordingTheme,
				done: () => {},
			},
		);
		const strip = component.render(80).find((line) => line.includes('First')) ?? '';
		component.dispose();
		expect(colors.filter((entry) => entry.text === 'First')).toEqual([{ color: 'accent', text: 'First' }]);
		expect(colors.filter((entry) => entry.text === 'Second')).toEqual([{ color: 'dim', text: 'Second' }]);
		expect(colors.filter((entry) => entry.text === 'Submit')).toEqual([{ color: 'dim', text: 'Submit' }]);
		expect(strip).toContain('First');
	});

	test('the cursor uses the heavy angle arrow', () => {
		const { rows, dispose } = renderOf([question(false)]);
		expect(rows.some((line) => line.includes('\u276f') && line.includes('\u25cb'))).toBe(true);
		expect(rows.join('\n')).not.toContain('\u25b6');
		dispose();
	});

	test('a description row is indented under its option and carries no marker', () => {
		const { rows, dispose } = renderOf([question(false)]);
		expect(rows.some((line) => /^ {5}Embedded, no server/.test(line))).toBe(true);
		expect(rows.join('\n')).not.toContain('\u21b3');
		dispose();
	});

	test('a narrow description wraps instead of clipping mid-word', () => {
		for (const width of [60, 32, 20]) {
			const { rows, dispose } = renderOf([question(false)], width);
			const described = rows.filter((line) => line.includes('\u21b3') || line.includes('server'));
			expect(described.length).toBeGreaterThan(0);
			for (const line of described) {
				expect(visibleWidth(line)).toBeLessThanOrEqual(width);
				expect(line).not.toContain('...');
			}
			dispose();
		}
	});

	test('space is hinted exactly when it is bound', () => {
		const multi = renderOf([question(true)]);
		expect(multi.rows.at(-2)).toContain('space toggle');
		multi.dispose();
		const lone = renderOf([question(false)]);
		expect(lone.rows.at(-2) ?? '').not.toContain('space');
		lone.dispose();
	});

	test('a narrow rail drops segments instead of truncating mid-word', () => {
		const { rows, dispose } = renderOf([question(true)], 20);
		const rail = rows.at(-2) ?? '';
		expect(visibleWidth(rail)).toBeLessThanOrEqual(20);
		expect(rail).toContain('esc dismiss');
		expect(rail).not.toContain('...');
		dispose();
	});

	test('the header label follows the question count', () => {
		const lone = renderOf([question(false)]);
		expect(lone.rows.some((line) => line.trim() === 'Question')).toBe(true);
		lone.dispose();
		const batch = renderOf([question(false), { ...question(false), id: 'q2', header: 'Q2?' }]);
		expect(batch.rows.some((line) => line.trim() === 'Questions')).toBe(true);
		batch.dispose();
	});
});

describe('custom answer box', () => {
	test('ctrl+J adds a newline and Enter commits the whole answer', async () => {
		const res = await executeWith(
			single({
				id: 'a',
				header: 'Note?',
				question: 'Note?',
				options: [{ label: 'A' }, { label: 'B' }],
			}),
			async (component) => {
				send(component, 'down');
				send(component, 'down');
				send(component, 'f');
				for (const ch of 'irst') send(component, ch);
				send(component, '\n');
				for (const ch of 'second') send(component, ch);
				send(component, 'enter');
			},
		);
		expect(res.details.results[0]?.customInput).toBe('first\nsecond');
		expect(textOf(res)).toContain('first');
		expect(textOf(res)).toContain('second');
	});
});

test('the box stays a seamless row: no editor borders, pencil glyph kept', () => {
	const component = componentFor([question(false)] as never, {
		tui: { requestRender: () => {}, terminal: { rows: 17 } } as never,
		theme: plainTheme,
		done: () => {},
	}) as DialogComponent;
	try {
		send(component, 'down');
		send(component, 'down');
		send(component, 'h');
		send(component, 'i');
		const rows = component.render(40);
		const borderRows = rows.filter((line) => /^─+$/.test(line.trim()));
		expect(borderRows.length).toBe(2);
		expect(rows.some((line) => line.includes('\u270e') && line.includes('hi'))).toBe(true);
	} finally {
		component.dispose();
	}
});

describe('custom box seamlessness', () => {
	function makeBox() {
		return componentFor([question(false)] as never, {
			tui: { requestRender: () => {}, terminal: { rows: 17 } } as never,
			theme: plainTheme,
			done: () => {},
		}) as DialogComponent;
	}

	function openCustomBoxWith(component: DialogComponent, lines: string[]) {
		send(component, 'down');
		send(component, 'down');
		lines.forEach((line, index) => {
			if (index > 0) send(component, '\n');
			for (const ch of line) send(component, ch);
		});
	}

	test('only the first line carries the cursor and pencil', () => {
		const component = makeBox();
		try {
			openCustomBoxWith(component, ['alpha', 'beta']);
			const rows = component.render(80);
			const pencilRows = rows.filter((line) => line.includes('\u270e'));
			expect(pencilRows.length).toBe(1);
			expect(pencilRows[0]).toContain('alpha');
			expect(rows.some((line) => line.includes('beta') && !line.includes('\u270e'))).toBe(true);
		} finally {
			component.dispose();
		}
	});

	test('up inside multi-line text stays in the box; at the top edge it exits', () => {
		const component = makeBox();
		try {
			openCustomBoxWith(component, ['alpha', 'beta']);
			send(component, 'up');
			expect(component.render(80).join('\n')).toContain('shift+enter newline');
			send(component, 'up');
			const rows = component.render(80).join('\n');
			expect(rows).toContain('select');
			expect(rows).not.toContain('shift+enter newline');
		} finally {
			component.dispose();
		}
	});

	test('down on a one-line box exits immediately', () => {
		const component = makeBox();
		try {
			openCustomBoxWith(component, ['alpha']);
			send(component, 'down');
			const rows = component.render(80).join('\n');
			expect(rows).toContain('select');
			expect(rows).not.toContain('shift+enter newline');
		} finally {
			component.dispose();
		}
	});

	test('up walks through wrapped rows of one unwrapped sentence before exiting', () => {
		const component = makeBox();
		try {
			send(component, 'down');
			send(component, 'down');
			// One continuous line, no newline: wraps to 6 visual rows at width 80.
			for (const ch of 'j'.repeat(450)) send(component, ch);
			// Ups must stay in the box while wrapped rows remain above the cursor.
			let ups = 0;
			for (; ups < 20; ups++) {
				send(component, 'up');
				if (!component.render(80).join('\n').includes('shift+enter newline')) break;
			}
			// Exiting must take several ups (one per visual row), not one.
			expect(ups).toBeGreaterThanOrEqual(4);
			expect(ups).toBeLessThanOrEqual(7);
		} finally {
			component.dispose();
		}
	});

	test('right and left move within the line without exiting', () => {
		const component = makeBox();
		try {
			openCustomBoxWith(component, ['alpha']);
			send(component, 'right');
			send(component, 'right');
			send(component, 'left');
			expect(component.render(80).join('\n')).toContain('shift+enter newline');
		} finally {
			component.dispose();
		}
	});

	test('pageUp scrolls the dialog, not the box cursor', () => {
		const component = makeBox();
		try {
			openCustomBoxWith(component, ['alpha', 'beta', 'gamma']);
			send(component, 'pageUp');
			const cursorRow = component.render(80).find((line) => line.includes('_pi:c'));
			expect(cursorRow).toBeDefined();
			expect(cursorRow).toContain('gamma');
		} finally {
			component.dispose();
		}
	});
});

describe('custom answer length caps', () => {
	function makeBox() {
		return componentFor([question(false)] as never, {
			tui: { requestRender: () => {}, terminal: { rows: 17 } } as never,
			theme: plainTheme,
			done: () => {},
		}) as DialogComponent;
	}

	function typeLines(component: DialogComponent, lines: string[]) {
		send(component, 'down');
		send(component, 'down');
		lines.forEach((line, index) => {
			if (index > 0) send(component, '\n');
			for (const ch of line) send(component, ch);
		});
	}

	test('a focused box shows the whole answer when it fits', () => {
		const component = makeBox();
		try {
			typeLines(
				component,
				Array.from({ length: 5 }, (_unused, index) => `line${index + 1}`),
			);
			const rows = component.render(80);
			const body = rows.filter((line) => /line\d+/.test(line));
			expect(body.length).toBe(5);
			expect(rows.some((line) => line.includes('more'))).toBe(false);
			expect(rows.some((line) => line.includes('_pi:c') && line.includes('line5'))).toBe(true);
		} finally {
			component.dispose();
		}
	});

	test('a focused box scrolls with the cursor when the answer overflows', () => {
		const component = makeBox();
		try {
			typeLines(
				component,
				Array.from({ length: 40 }, (_unused, index) => `line${index + 1}`),
			);
			const rows = component.render(80);
			const body = rows.filter((line) => /line\d+/.test(line));
			expect(body.length).toBe(5);
			expect(body.at(-1) ?? '').toContain('line40');
			expect(rows.some((line) => line.includes('_pi:c') && line.includes('line40'))).toBe(true);
		} finally {
			component.dispose();
		}
	});

	test('an unfocused answer keeps its line structure, capped with a hint', () => {
		const component = makeBox();
		try {
			typeLines(
				component,
				Array.from({ length: 10 }, (_unused, index) => `line${index + 1}`),
			);
			send(component, 'esc');
			const rows = component.render(80);
			const first = rows.find((line) => line.includes('line1')) ?? '';
			expect(first).not.toContain('line2');
			expect(rows.some((line) => line.includes('line5'))).toBe(true);
			expect(rows.some((line) => line.includes('line6'))).toBe(false);
			expect(rows.some((line) => line.includes('more'))).toBe(true);
		} finally {
			component.dispose();
		}
	});

	test('the more-count is exact for seven lines', () => {
		const component = makeBox();
		try {
			typeLines(
				component,
				Array.from({ length: 7 }, (_unused, index) => `line${index + 1}`),
			);
			send(component, 'esc');
			const rows = component.render(80);
			expect(rows.some((line) => line.includes('line5'))).toBe(true);
			expect(rows.some((line) => line.includes('\u2026 2 more'))).toBe(true);
			expect(rows.some((line) => line.includes('line6'))).toBe(false);
		} finally {
			component.dispose();
		}
	});

	test('the focused box announces its scroll with arrows', () => {
		const component = makeBox();
		try {
			typeLines(
				component,
				Array.from({ length: 8 }, (_unused, index) => `line${index + 1}`),
			);
			expect(component.render(80).join('\n')).toContain('\u2191 scroll');
			for (let i = 0; i < 7; i++) send(component, 'up');
			expect(component.render(80).join('\n')).toContain('\u2193 scroll');
		} finally {
			component.dispose();
		}
	});

	test('a short focused answer has no scroll hint', () => {
		const component = makeBox();
		try {
			typeLines(component, ['one', 'two', 'three']);
			expect(component.render(80).join('\n')).not.toContain('scroll');
		} finally {
			component.dispose();
		}
	});

	test('focused and unfocused windows show the same number of rows', () => {
		const component = componentFor([question(false)] as never, {
			tui: { requestRender: () => {}, terminal: { rows: 40 } } as never,
			theme: plainTheme,
			done: () => {},
		}) as DialogComponent;
		try {
			send(component, 'down');
			send(component, 'down');
			for (let i = 1; i <= 10; i++) {
				if (i > 1) send(component, '\n');
				for (const ch of `line${i}`) send(component, ch);
			}
			const focused = component.render(80).filter((line) => /line\d+/.test(line));
			expect(focused.length).toBe(MAX_CUSTOM_ROWS);
			expect(focused.at(-1) ?? '').toContain('line10');
			expect(component.render(80).some((line) => line.includes('scroll'))).toBe(true);

			send(component, 'esc');
			const unfocused = component.render(80).filter((line) => /line\d+/.test(line));
			expect(unfocused.length).toBe(MAX_CUSTOM_ROWS);
		} finally {
			component.dispose();
		}
	});
});

describe('custom box visual-row windowing', () => {
	function makeBox() {
		return componentFor([question(false)] as never, {
			tui: { requestRender: () => {}, terminal: { rows: 17 } } as never,
			theme: plainTheme,
			done: () => {},
		}) as DialogComponent;
	}

	test('an unfocused wrapped answer is capped by visual rows', () => {
		const component = makeBox();
		try {
			send(component, 'down');
			send(component, 'down');
			for (const ch of 'word '.repeat(40)) send(component, ch);
			send(component, 'enter');
			const rows = component.render(40);
			const bodyRows = rows.filter((line) => line.includes('word'));
			expect(bodyRows.length).toBeLessThanOrEqual(5);
			expect(rows.some((line) => line.includes('more'))).toBe(true);
		} finally {
			component.dispose();
		}
	});
});

describe('custom box scrolls wrapped text like a human sees it', () => {
	function makeBox() {
		return componentFor([question(false)] as never, {
			tui: { requestRender: () => {}, terminal: { rows: 17 } } as never,
			theme: plainTheme,
			done: () => {},
		}) as DialogComponent;
	}

	test('one long sentence scrolls its top away as you type past the edge', () => {
		const component = makeBox();
		try {
			send(component, 'down');
			send(component, 'down');
			// Mark the start of the sentence distinctly so we can tell if it scrolled away.
			for (const ch of 'START') send(component, ch);
			for (const ch of 'x'.repeat(320)) send(component, ch);
			const rows = component.render(50);
			const boxRows = rows.filter((line) => line.includes('xxx') || line.includes('START') || line.includes('\u270e'));
			// Window holds 5 visual rows.
			expect(boxRows.length).toBeLessThanOrEqual(5);
			// The START of the sentence must have scrolled out of view (cursor is at the end).
			expect(rows.some((line) => line.includes('START'))).toBe(false);
			// But the cursor marker must be present (we're viewing the end).
			expect(rows.some((line) => line.includes('_pi:c'))).toBe(true);
		} finally {
			component.dispose();
		}
	});

	test('a sentence that fits stays fully visible with no scroll', () => {
		const component = makeBox();
		try {
			send(component, 'down');
			send(component, 'down');
			for (const ch of 'x'.repeat(40)) send(component, ch);
			const rows = component.render(50);
			expect(rows.some((line) => line.includes('\u270e') && line.includes('xxx'))).toBe(true);
			expect(rows.some((line) => line.includes('scroll'))).toBe(false);
		} finally {
			component.dispose();
		}
	});

	test('the window follows the cursor back through wrapped text', () => {
		const component = makeBox();
		try {
			send(component, 'down');
			send(component, 'down');
			for (const ch of 'START') send(component, ch);
			for (const ch of 'word '.repeat(60)) send(component, ch);
			expect(component.render(50).join('\n')).not.toContain('START');
			for (let i = 0; i < 400; i++) send(component, 'left');
			const rows = component.render(50);
			// Cursor overlays the first grapheme, so the row reads `S<marker>TART`.
			expect(rows.join('\n')).toContain('TART');
			expect(rows.join('\n')).toContain('\u2193 scroll');
			expect(rows.some((line) => line.includes('_pi:c'))).toBe(true);
		} finally {
			component.dispose();
		}
	});
});
