import { describe, expect, it } from 'bun:test';
import { explainMiss, findMatch } from '../src/domain/matcher';

describe('findMatch tiers', () => {
	it('exact match returns byte-identical text at the exact tier', () => {
		const content = 'fn main() {\n    println!("hello");\n}';
		const result = findMatch(content, 'println!("hello");');
		expect(result).not.toBeNull();
		expect(result!.actual).toBe('println!("hello");');
		expect(result!.passName).toBe('exact');
	});
});

describe('findMatch normalized tier', () => {
	it('matches smart-quote drift at the normalized tier', () => {
		const content = 'const greeting = "hello";';
		const result = findMatch(content, 'const greeting = \u201Chello\u201D;');
		expect(result).not.toBeNull();
		expect(result!.passName).toBe('normalized');
	});

	it('matches trailing-whitespace drift at the normalized tier', () => {
		const content = 'let x = 1;   \nlet y = 2;';
		const result = findMatch(content, 'let x = 1;\nlet y = 2;');
		expect(result).not.toBeNull();
		expect(result!.passName).toBe('normalized');
	});
});

it('matches internal whitespace collapse at the normalized tier', () => {
	const content = 'let   x  =   1;';
	const result = findMatch(content, 'let x = 1;');
	expect(result).not.toBeNull();
	expect(result!.passName).toBe('normalized');
});

it('matches literal escape sequences at the normalized tier', () => {
	const content = 'const s = "a\nb";'.replace('\\n', '\n');
	const oldText = 'const s = "a\\nb";';
	const result = findMatch(content, oldText);
	expect(result).not.toBeNull();
	expect(result!.passName).toBe('normalized');
});

describe('findMatch fuzzy tier', () => {
	it('accepts a 7-line block with indentation drift and one changed middle line', () => {
		const file = [
			'import fs from "node:fs";',
			'',
			'export function load(path) {',
			'  const raw = fs.readFileSync(path);',
			'  const parsed = JSON.parse(raw);',
			'  if (!parsed.name) {',
			'    throw new Error("missing name");',
			'  }',
			'  return parsed;',
			'}',
		].join('\n');
		const oldText = [
			'export function load(path) {',
			'const raw = fs.readFileSync(path);',
			'const parsed = JSON.parse(raw);',
			'if (!parsed.label) {',
			'throw new Error("missing name");',
			'}',
			'return parsed;',
		].join('\n');

		const result = findMatch(file, oldText);

		expect(result).not.toBeNull();
		expect(result!.passName).toBe('fuzzy');
		expect(result!.actual).toBe(file.split('\n').slice(2, 9).join('\n'));
	});
});

describe('findMatch fuzzy thresholds', () => {
	const driftedBlock = (middle: string) =>
		[
			'export function load(path) {',
			'const raw = fs.readFileSync(path);',
			'const parsed = JSON.parse(raw);',
			`if (!parsed.${middle}) {`,
			'throw new Error("missing name");',
			'}',
			'return parsed;',
		].join('\n');
	const driftedFile = (middle: string) =>
		[
			'import fs from "node:fs";',
			'',
			'export function load(path) {',
			'  const raw = fs.readFileSync(path);',
			'  const parsed = JSON.parse(raw);',
			`  if (!parsed.${middle}) {`,
			'    throw new Error("missing name");',
			'  }',
			'  return parsed;',
			'}',
		].join('\n');

	it('accepts at exactly the 0.85 similarity bar (17/20 lines)', () => {
		const yourLines = Array.from({ length: 20 }, (_, i) => `line ${i} = ${i};`);
		const fileLines = yourLines.map((l, i) => (i === 4 || i === 11 || i === 17 ? `line ${i} = DIFF;` : l));
		const result = findMatch(fileLines.join('\n'), yourLines.join('\n'));
		expect(result).not.toBeNull();
		expect(result!.passName).toBe('fuzzy');
	});

	it('refuses below the bar (16/20)', () => {
		const yourLines = Array.from({ length: 20 }, (_, i) => `line ${i} = ${i};`);
		const fileLines = yourLines.map((l, i) => (i === 4 || i === 11 || i === 15 || i === 17 ? `line ${i} = DIFF;` : l));
		const result = findMatch(fileLines.join('\n'), yourLines.join('\n'));
		expect(result).toBeNull();
	});

	it('accepts comment-only drift across the block as a full match', () => {
		const yourLines = Array.from({ length: 10 }, (_, i) => `let v${i} = ${i};`);
		const fileLines = yourLines.map((l, i) => (i % 3 === 0 ? `${l} // drifted note` : l));
		const result = findMatch(fileLines.join('\n'), yourLines.join('\n'));
		expect(result).not.toBeNull();
		expect(result!.passName).toBe('fuzzy');
	});

	it('refuses a 2-line oldText instead of fuzzy-matching it', () => {
		const result = findMatch('alpha\nbeta-x\ngamma\n', 'alpha\nbeta-x-x');
		expect(result).toBeNull();
	});

	it('refuses two identical drifted blocks as ambiguous', () => {
		const block = driftedFile('name').split('\n').slice(2, 9).join('\n');
		const file = `${block}\n\nseparator\n\n${block}`;
		const result = findMatch(file, driftedBlock('label'));
		expect(result).toBeNull();
	});
});

describe('explainMiss region hints', () => {
	it('names the full region when the block grew 5 lines beyond the query', async () => {
		const extra = ['  extra();', '  extra2();', '  extra3();', '  extra4();', '  extra5();'];
		const file = [
			'function big() {',
			'  const a = 1;',
			...extra,
			'  const b = 2;',
			'  const c = 3;',
			'  const d = 4;',
			'  return [a, b, c, d];',
			'}',
		].join('\n');
		const oldText = [
			'function big() {',
			'  const a = 1;',
			'  const b = 2;',
			'  const c = 3;',
			'  const d = 4;',
			'  return [a, b, c, d];',
			'}',
		].join('\n');

		const hint = explainMiss(file, oldText);

		expect(hint).not.toBeNull();
		expect(hint!.startLine).toBeLessThanOrEqual(1);
		expect(hint!.endLine).toBeGreaterThanOrEqual(10);
	});
});
