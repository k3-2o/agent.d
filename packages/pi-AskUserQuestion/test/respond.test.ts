import { describe, expect, test } from 'bun:test';
import { buildSingleResponse, formatResultItem } from '../src/respond';
import type { ResultItem } from '../src/types';

function item(partial: Partial<ResultItem>): ResultItem {
	const { multi, ...rest } = partial;
	return {
		id: 'q1',
		header: 'Q?',
		question: 'Q?',
		options: [],
		selected: [],
		selectedLabels: [],
		...rest,
		multi: multi ?? false,
	};
}

function withOptions(partial: Partial<ResultItem>): ResultItem {
	return {
		...item(partial),
		options: [
			{ label: 'SQLite', value: 'sqlite' },
			{ label: 'Postgres', value: 'pg' },
		],
	};
}

describe('buildSingleResponse', () => {
	test('selected option', () => {
		expect(buildSingleResponse(item({ selectedLabels: ['Postgres'] }))).toBe('User selected: Postgres');
	});

	test('custom input is quoted, multiline indented', () => {
		const text = buildSingleResponse(item({ customInput: 'do the other thing\ncarefully' }));
		expect(text).toBe('User provided custom input:   do the other thing\n  carefully');
	});

	test('no selection is reported as cancelled', () => {
		expect(buildSingleResponse(item({}))).toBe('User cancelled the question');
	});
});

describe('formatResultItem', () => {
	test('shows display labels including the recommended badge', () => {
		const choice = withOptions({ selectedLabels: ['SQLite'], recommended: 0 });
		expect(formatResultItem(choice)).toBe('q1: SQLite (Recommended)');
	});

	test('custom input keeps every line, indented', () => {
		expect(formatResultItem(item({ customInput: 'line one\nline two' }))).toBe('q1 (custom):\n  line one\n  line two');
	});

	test('skipped questions are reported as skipped, unanswered otherwise', () => {
		expect(formatResultItem(item({ unanswered: true }))).toBe('q1: (skipped, no answer)');
		expect(formatResultItem(item({}))).toBe('q1: (unanswered)');
	});
});

describe('multi-select answers', () => {
	const offered = ['Alpha', 'Beta', 'Gamma'];
	const picked = (selected: string[]): ResultItem => ({
		id: 'q1',
		header: 'Pick several?',
		question: 'Pick several?',
		options: offered.map((label) => ({ label, value: label })),
		multi: true,
		selected,
		selectedLabels: selected,
	});

	test('a batch answer reports every selected label', () => {
		expect(formatResultItem(picked(['Alpha', 'Beta', 'Gamma']))).toBe('q1: Alpha, Beta, Gamma');
	});

	test('a single-question answer reports every selected label', () => {
		expect(buildSingleResponse(picked(['Alpha', 'Beta']))).toBe('User selected: Alpha, Beta');
	});

	test('each label keeps its own display form', () => {
		const sel = picked(['Beta', 'Gamma']);
		expect(formatResultItem({ ...sel, recommended: 1 })).toBe('q1: Beta (Recommended), Gamma');
	});

	test('one selection is unchanged', () => {
		expect(buildSingleResponse(picked(['Alpha']))).toBe('User selected: Alpha');
		expect(formatResultItem(picked(['Alpha']))).toBe('q1: Alpha');
	});
});
