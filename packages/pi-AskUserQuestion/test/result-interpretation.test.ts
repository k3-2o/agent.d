import { describe, expect, test } from 'bun:test';
import { displayLabelsFor, interpretResultItem } from '../src/result-interpretation';
import type { ResultItem } from '../src/types';

function item(partial: Partial<ResultItem>): ResultItem {
	const { multi, ...rest } = partial;
	return {
		id: 'q1',
		header: 'Q?',
		question: 'Q?',
		options: [
			{ label: 'SQLite', value: 'sqlite' },
			{ label: 'Postgres', value: 'pg' },
		],
		selected: [],
		selectedLabels: [],
		...rest,
		multi: multi ?? false,
	};
}

describe('displayLabelsFor', () => {
	test('badges the recommended index from the stored result', () => {
		const labels = displayLabelsFor(item({ recommended: 1 }));
		expect(labels).toEqual(['SQLite', 'Postgres (Recommended)']);
	});

	test('without a recommended index every label stays plain', () => {
		expect(displayLabelsFor(item({}))).toEqual(['SQLite', 'Postgres']);
	});

	test('never double-badges a label that already carries the suffix', () => {
		const colliding = item({
			options: [
				{ label: 'Retry', value: 'Retry' },
				{ label: 'Retry (Recommended)', value: 'Retry (Recommended)' },
			],
			recommended: 0,
			selected: [],
			selectedLabels: [],
		});
		expect(displayLabelsFor(colliding)).toEqual(['Retry (Recommended)', 'Retry (Recommended) (2)']);
	});
});

describe('interpretResultItem', () => {
	test('custom input wins over any selection', () => {
		const result = interpretResultItem(item({ customInput: 'mine', selectedLabels: ['SQLite'] }), ['a', 'b']);
		expect(result).toEqual({ kind: 'custom', text: 'mine' });
	});

	test('selected labels show in their display form', () => {
		const result = interpretResultItem(item({ selectedLabels: ['SQLite'] }), ['SQLite (Recommended)', 'Postgres']);
		expect(result).toEqual({ kind: 'selected', labels: ['SQLite (Recommended)'] });
	});

	test('an unanswered item is skipped, anything else is unanswered', () => {
		expect(interpretResultItem(item({}), ['a', 'b'])).toEqual({ kind: 'empty', reason: 'unanswered' });
		expect(interpretResultItem(item({ unanswered: true }), ['a', 'b'])).toEqual({ kind: 'empty', reason: 'skipped' });
	});
});
