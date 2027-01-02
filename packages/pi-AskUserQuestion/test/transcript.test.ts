import { describe, expect, test } from 'bun:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { createAskUserQuestionDefinition } from '../index';
import { canonicalize } from '../src/normalize';
import type { AskUserQuestionResult } from '../src/types';
import { plainTheme } from './helpers';

const def = createAskUserQuestionDefinition();

const markedTheme = {
	fg: (color: string, text: string) => `{${color}}${text}{/${color}}`,
	bold: (text: string) => `{b}${text}{/b}`,
} as never;

function renderLines(
	result: { content: readonly unknown[]; details: unknown },
	theme: unknown = plainTheme,
	width = 120,
): readonly string[] {
	return (
		def.renderResult!(result as never, { expanded: false, isPartial: false }, theme as never, undefined as never) as {
			render(width: number): readonly string[];
		}
	)
		.render(width)
		.map((line) => line.trimEnd());
}

describe('renderResult: provenance header', () => {
	test('a completed result renders an Ask header as its first line', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [{ id: 'q1', question: 'One?', options: [{ label: 'A' }], multi: false, selectedLabels: ['A'] }],
			},
		});
		expect(lines[0]).toBe('  Ask');
	});

	test('an error result renders the header above its error line', () => {
		const lines = renderLines({
			content: [],
			details: { results: [], error: 'Error: at least one question with options is required' },
		});
		expect(lines[0]).toBe('  Ask');
		expect(lines[1]).toContain('Error:');
	});

	test('cancelled result renders nothing', () => {
		const lines = renderLines({
			content: [{ type: 'text', text: 'User cancelled.' }],
			details: { results: [], cancelled: true },
		});
		expect(lines).toEqual([]);
	});

	test('missing details falls back to content text under the header', () => {
		const lines = renderLines({ content: [{ type: 'text', text: 'Something went wrong' }], details: undefined });
		expect(lines[0]).toBe('  Ask');
		expect(lines.join('\n')).toContain('Something went wrong');
	});
});

describe('renderResult: question and answer layout', () => {
	test('picks show as a question line and an answer line, not a re-rendered menu', () => {
		const lines = renderLines({
			content: [{ type: 'text', text: 'User selected: Postgres' }],
			details: {
				results: [
					{
						id: 'db',
						question: 'Which database?',
						options: [{ label: 'SQLite' }, { label: 'Postgres' }],
						multi: false,
						recommended: 0,
						selectedLabels: ['SQLite'],
					},
				],
			},
		});
		const text = lines.join('\n');
		expect(text.split('Which database?').length - 1).toBe(1);
		expect(text).not.toContain('\u25cb');
		expect(lines).toContain('  Which database?');
		expect(lines).toContain('  SQLite');
		expect(text).not.toContain('(Recommended)');
	});

	test('question renders muted and answer renders bold text', () => {
		const lines = renderLines(
			{
				content: [],
				details: {
					results: [{ id: 'q1', question: 'One?', options: [{ label: 'A' }], multi: false, selectedLabels: ['A'] }],
				},
			},
			markedTheme,
		);
		const text = lines.join('\n');
		expect(text).toContain('{dim}Ask{/dim}');
		expect(text).toContain('{muted}One?{/muted}');
		expect(text).toContain('{text}{b}A{/b}{/text}');
	});

	test('renderResult never carries the recommended badge', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{
						id: 'a',
						question: 'Pick?',
						options: [{ label: 'A' }, { label: 'B' }],
						multi: false,
						recommended: 1,
						selectedLabels: ['B'],
					},
				],
			},
		});
		expect(lines.join('\n')).toBe(['  Ask', '', '  Pick?', '  B'].join('\n'));
	});

	test('batched questions are separated by one blank line with no trailing blank', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{ id: 'q1', question: 'One?', options: [{ label: 'A' }], multi: false, selectedLabels: ['A'] },
					{ id: 'q2', question: 'Two?', options: [{ label: 'B' }], multi: false, selectedLabels: ['B'] },
				],
			},
		});
		expect(lines.join('\n')).toBe(['  Ask', '', '  One?', '  A', '', '  Two?', '  B'].join('\n'));
	});

	test('skipped questions report why under the question line', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{
						id: 'a',
						question: 'Skip me?',
						options: [{ label: 'A' }],
						multi: false,
						selectedLabels: [],
						unanswered: true,
					},
				],
			},
		});
		expect(lines).toContain('  Skip me?');
		expect(lines.join('\n')).toContain('skipped');
	});
});

describe('renderResult: custom and multi answers', () => {
	test('custom input carries (custom) on the question line with the answer under it', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{
						id: 'a',
						question: 'Ask?',
						options: [{ label: 'A' }],
						multi: false,
						selectedLabels: [],
						customInput: 'my answer',
					},
				],
			},
		});
		expect(lines.join('\n')).toBe(['  Ask', '', '  Ask? (custom)', '  my answer'].join('\n'));
	});

	test('custom multi-line answers indent continuation lines under the answer', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{
						id: 'a',
						question: 'Ask?',
						options: [{ label: 'A' }],
						multi: false,
						selectedLabels: [],
						customInput: 'first line\nsecond line',
					},
				],
			},
		});
		expect(lines.join('\n')).toBe(['  Ask', '', '  Ask? (custom)', '  first line', '    second line'].join('\n'));
	});

	test('multi-select joins picked labels on one answer line', () => {
		const lines = renderLines({
			content: [],
			details: {
				results: [
					{
						id: 'm',
						question: 'Pick all?',
						options: [{ label: 'A' }, { label: 'B' }],
						multi: true,
						selectedLabels: ['A', 'B'],
					},
				],
			},
		});
		expect(lines.join('\n')).toBe(['  Ask', '', '  Pick all?', '  A, B'].join('\n'));
	});
});

describe('renderResult: width safety', () => {
	test('no line exceeds the component width with wide characters and long questions', () => {
		const result = {
			content: [] as never,
			details: {
				results: [
					{
						id: 'a',
						question: 'A question'.repeat(20),
						options: [{ label: '옵션 🚀 하나' }],
						multi: false,
						selectedLabels: ['옵션 🚀 하나'],
					},
				],
			},
		} as never;
		const component = def.renderResult!(
			result,
			{ expanded: false, isPartial: false },
			plainTheme as never,
			undefined as never,
		) as {
			render(width: number): readonly string[];
		};
		for (const width of [80, 40]) {
			for (const line of component.render(width)) {
				expect(visibleWidth(line)).toBeLessThanOrEqual(width);
			}
		}
	});
});

describe('renderResult is stateless', () => {
	const answered = {
		results: [
			{
				id: 'q1',
				question: 'How are you?',
				options: [{ label: 'A' }],
				multi: false,
				selectedLabels: ['A'],
			},
		],
	};

	test('renders the answer and leaves renderer state untouched', () => {
		const state: Record<string, unknown> = {};
		const lines = (
			def.renderResult!(
				{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
				{ expanded: false, isPartial: false },
				plainTheme as never,
				{ state } as never,
			) as { render(width: number): readonly string[] }
		).render(60);
		expect(lines.join('\n')).toContain('  A');
		expect(state).toEqual({});
	});

	test('expanded and collapsed result renders are identical', () => {
		const renderAt = (expanded: boolean) =>
			(
				def.renderResult!(
					{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
					{ expanded, isPartial: false },
					plainTheme as never,
					undefined as never,
				) as { render(w: number): readonly string[] }
			)
				.render(60)
				.join('\n');
		expect(renderAt(true)).toBe(renderAt(false));
	});
});

describe('question input contracts', () => {
	test('a question with no options never reaches rendering (canonicalize throws)', () => {
		expect(() =>
			canonicalize({
				questions: [{ id: 'q2', header: 'h2', question: 'Empty?', options: [] }],
			}),
		).toThrow(/labeled option/);
	});
});
