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

function renderCount(component: { render(width: number): readonly string[] }, needle: string): number {
	const lines = component.render(120);
	return lines.join('\n').split(needle).length - 1;
}

describe('renderResult regression: cancelled results', () => {
	test('cancelled result renders nothing', () => {
		const component = def.renderResult!(
			{
				content: [
					{
						type: 'text',
						text: "User cancelled the question. Do not proceed with assumptions - wait for the user's next instruction.",
					},
				],
				details: { results: [], cancelled: true },
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		expect(component.render(120)).toEqual([]);
	});

	test('error result renders a single line', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: { results: [], error: 'Error: at least one question with options is required' },
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		expect(component.render(120).join('\n')).toContain('Error:');
	});

	test('missing details falls back to content text', () => {
		const component = def.renderResult!(
			{ content: [{ type: 'text', text: 'Something went wrong' }], details: undefined as never },
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		expect(component.render(120).join('\n')).toContain('Something went wrong');
	});
});

describe('renderResult: answered results are pure and well-formed', () => {
	test('picks show as a single answer line, not a re-rendered menu', () => {
		const component = def.renderResult!(
			{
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
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		const dupCount = text.split('Which database?').length - 1;
		expect(dupCount).toBe(0);
		expect(renderCount(component, '\u25cb')).toBe(0);
		expect(text).toContain('\u2713 SQLite');
		expect(text).not.toContain('(Recommended)');
	});

	test('question renders muted and answer renders text', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{ id: 'q1', question: 'One?', options: [{ label: 'A' }], multi: false, selectedLabels: ['A'] },
						{ id: 'q2', question: 'Two?', options: [{ label: 'B' }], multi: false, selectedLabels: ['B'] },
					],
				},
			} as never,
			{ expanded: false, isPartial: false },
			markedTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text).toContain('{muted}One?{/muted}');
		expect(text).toContain('{text}A{/text}');
	});

	test('renderResult never carries the recommended badge', () => {
		const component = def.renderResult!(
			{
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
			} as never,
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text.trim()).toBe('\u2713 B');
		expect(text).not.toContain('(Recommended)');
	});

	test('single-question result does not echo the header or question (BUG-24)', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{
							id: 'db',
							question: 'Which skill?',
							options: [{ label: 'Play an instrument' }],
							multi: false,
							recommended: 0,
							selectedLabels: ['Play an instrument'],
						},
					],
				},
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text).not.toContain('Random question');
		expect(text).not.toContain('Which skill?');
		expect(text.trim()).toBe('\u2713 Play an instrument');
	});

	test('multi-question results show question and answer without the header', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{
							id: 'q1',
							question: 'One?',
							options: [{ label: 'A' }],
							multi: false,
							selectedLabels: ['A'],
						},
						{
							id: 'q2',
							question: 'Two?',
							options: [{ label: 'B' }],
							multi: false,
							selectedLabels: ['B'],
						},
					],
				},
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text).toContain('One? \u2192 \u2713 A');
		expect(text).toContain('Two? \u2192 \u2713 B');
		expect(text).not.toContain('[H1]');
	});

	test('custom input renders one line per question', () => {
		const component = def.renderResult!(
			{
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
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text).toContain('\u2713 (custom) my answer');
		expect(text).not.toContain('Ask?');
	});

	test('multi-select joins picked labels', () => {
		const component = def.renderResult!(
			{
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
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		const text = component.render(120).join('\n');
		expect(text).toContain('\u2713 A, B');
		expect(text).not.toContain('Pick all?');
	});

	test('no line exceeds the component width', () => {
		const component = def.renderResult!(
			{
				content: [],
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
			},
			{ expanded: false, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(width: number): readonly string[] };
		for (const width of [80, 40]) {
			for (const line of component.render(width)) {
				expect(visibleWidth(line)).toBeLessThanOrEqual(width);
			}
		}
	});
});

function renderResultText(details: AskUserQuestionResult | undefined, expanded: boolean): string {
	return (
		def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details } as never,
			{ expanded, isPartial: false },
			plainTheme,
			undefined as never,
		) as { render(w: number): readonly string[] }
	)
		.render(60)
		.join('\n');
}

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
		const component = def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
			{ expanded: false, isPartial: false },
			plainTheme,
			{ state } as never,
		) as { render(width: number): readonly string[] };
		expect(component.render(60).join('\n')).toContain('\u2713 A');
		expect(state).toEqual({});
	});

	test('expanded and collapsed result renders are identical', () => {
		expect(renderResultText(answered, true)).toBe(renderResultText(answered, false));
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
