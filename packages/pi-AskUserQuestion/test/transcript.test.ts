import { describe, expect, test } from 'bun:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { createAskUserQuestionDefinition } from '../index';
import { canonicalize } from '../src/normalize';
import type { AskRendererState } from '../src/transcript';
import { plainTheme } from './helpers';

const def = createAskUserQuestionDefinition();

function contextFor(state: AskRendererState, invalidate: () => void = () => {}) {
	return { state, invalidate } as never;
}

function renderCount(component: { render(width: number): readonly string[] }, needle: string): number {
	const lines = component.render(120);
	return lines.join('\n').split(needle).length - 1;
}

describe('renderResult regression: cancelled results', () => {
	test('cancelled result renders a single line', () => {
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
		expect(renderCount(component, '\u2717 Cancelled')).toBe(1);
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
							header: 'Which database?',
							question: 'Which database?',
							options: [
								{ label: 'SQLite', value: 'sqlite' },
								{ label: 'Postgres', value: 'pg' },
							],
							multi: false,
							recommended: 0,
							selected: ['sqlite'],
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
		expect(text).toContain('\u2713 SQLite (Recommended)');
	});

	test('single-question result does not echo the header or question (BUG-24)', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{
							id: 'db',
							header: 'Random question',
							question: 'Which skill?',
							options: [{ label: 'Play an instrument', value: 'x' }],
							multi: false,
							recommended: 0,
							selected: ['x'],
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
		expect(text.trim()).toBe('\u2713 Play an instrument (Recommended)');
	});

	test('multi-question results keep the header and question prefix', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{
							id: 'q1',
							header: 'H1',
							question: 'One?',
							options: [{ label: 'A', value: 'a' }],
							multi: false,
							selected: ['a'],
							selectedLabels: ['A'],
						},
						{
							id: 'q2',
							header: 'Two?',
							question: 'Two?',
							options: [{ label: 'B', value: 'b' }],
							multi: false,
							selected: ['b'],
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
		expect(text).toContain('[H1] One? \u2192 \u2713 A');
		expect(text).toContain('Two? \u2192 \u2713 B');
	});

	test('custom input renders one line per question', () => {
		const component = def.renderResult!(
			{
				content: [],
				details: {
					results: [
						{
							id: 'a',
							header: 'Ask?',
							question: 'Ask?',
							options: [{ label: 'A', value: 'a' }],
							multi: false,
							selected: [],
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
							header: 'Pick all?',
							question: 'Pick all?',
							options: [
								{ label: 'A', value: 'a' },
								{ label: 'B', value: 'b' },
							],
							multi: true,
							selected: ['a', 'b'],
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
							header: 'A question',
							question: 'A question'.repeat(20),
							options: [{ label: '옵션 🚀 하나', value: 'x' }],
							multi: false,
							selected: ['x'],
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

function renderResultText(details: AskRendererState['stashed'], expanded: boolean): string {
	return (
		def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details } as never,
			{ expanded, isPartial: false },
			plainTheme,
			contextFor({}),
		) as { render(w: number): readonly string[] }
	)
		.render(60)
		.join('\n');
}

describe('renderResult stashing', () => {
	const answered = {
		results: [
			{
				id: 'q1',
				header: 'How are you?',
				question: 'How are you?',
				options: [{ label: 'A', value: 'A' }],
				multi: false,
				selected: ['A'],
				selectedLabels: ['A'],
			},
		],
	};

	test('first arrival shows the answer line and stashes the details', async () => {
		let invalidations = 0;
		const state: AskRendererState = {};
		const context = contextFor(state, () => {
			invalidations += 1;
		});

		const first = def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
			{ expanded: false, isPartial: false },
			plainTheme,
			context,
		) as { render(width: number): readonly string[] };
		expect(first.render(120).join('\n')).toContain('\u2713 A');
		expect(state.stashed).toBe(answered);
		expect(state.permanent).toBeUndefined();

		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(invalidations).toBe(1);
	});

	test('renderResult shows nothing once the row is permanent', () => {
		const state: AskRendererState = { stashed: answered, permanent: true };
		const component = def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
			{ expanded: false, isPartial: false },
			plainTheme,
			contextFor(state),
		) as { render(width: number): readonly string[] };
		expect(component.render(60)).toEqual([]);
	});

	test('a missing invalidate leaves the answer rows visible', () => {
		const state: AskRendererState = {};
		const component = def.renderResult!(
			{ content: [{ type: 'text', text: 'x' }], details: answered } as never,
			{ expanded: false, isPartial: false },
			plainTheme,
			contextFor(state),
		) as { render(width: number): readonly string[] };
		expect(component.render(60).join('\n')).toContain('A');
		expect(state.stashed).toBe(answered);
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
