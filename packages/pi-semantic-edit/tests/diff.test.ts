import { describe, expect, it } from 'bun:test';
import { diffLines, tokenFingerprint } from '../src/domain/diff';

describe('diffLines', () => {
	it('scores an 0.8-similarity window honestly, leaving the accept decision to the caller', () => {
		const file = ['alpha', 'bravo', 'charlie', 'delta', 'echo'].join('\n');
		const oldText = ['alpha', 'bravo', 'CHARLIE', 'delta', 'echo'].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(0.8, 5);
		expect(result!.best.startLine).toBe(0);
	});

	it('names the differing line when the file has an inserted comment', () => {
		const file = [
			'function load(path) {',
			'  const raw = read(path);',
			'  // validate input',
			'  if (!raw) throw new Error("empty");',
			'  return raw;',
			'}',
		].join('\n');
		const oldText = [
			'function load(path) {',
			'const raw = read(path);',
			'if (!raw) throw new Error("empty");',
			'return raw;',
		].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(4 / 5, 5);
		expect(result!.best.startLine).toBe(0);
		expect(result!.best.endLine).toBe(5);
		expect(result!.best.changedLines).toEqual([
			{ kind: 'insert', fileLineNumber: 2, yourLine: '', fileLine: '  // validate input' },
		]);
	});

	it('locates a 7-line block with indentation drift and one changed middle line', () => {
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

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(6 / 7, 5);
		expect(result!.best.startLine).toBe(2);
		expect(result!.best.endLine).toBe(9);
	});
});

describe('diffLines ambiguity and edges', () => {
	it('reports two identical drifted blocks as a tied best match', () => {
		const drifted = ['alpha', 'BRAVO', 'charlie', 'delta', 'echo'];
		const file = [...drifted, 'separator', ...drifted].join('\n');
		const oldText = ['alpha', 'bravo', 'charlie', 'delta', 'echo'].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(0.8, 5);
		expect(result!.isBestUnique).toBe(false);
	});

	it('returns null for empty oldText', () => {
		expect(diffLines('', 'some content')).toBeNull();
	});

	it('matches when oldText spans the whole file', () => {
		const content = ['one', 'two', 'three'].join('\n');
		const result = diffLines('one\ntwo\nTHREE', content);
		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(2 / 3, 5);
		expect(result!.best.startLine).toBe(0);
		expect(result!.best.endLine).toBe(3);
	});

	it('anchors correctly when oldText lines repeat in the file', () => {
		const file = ['x', 'return null;', 'x', 'return null;', 'x', 'real();', 'x'].join('\n');
		const oldText = ['return null;', 'x', 'real();'].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.startLine).toBe(3);
		expect(result!.best.endLine).toBe(6);
		expect(result!.best.similarity).toBeCloseTo(1, 5);
	});
});

describe('tokenFingerprint line equality', () => {
	it('strips string and comment contents, keeps code tokens', () => {
		expect(tokenFingerprint('lines.push(`Order ${order.id} — status: ${order.status}`);')).toBe(
			tokenFingerprint('lines.push(`Order ${order.user} is different`);'),
		);
		expect(tokenFingerprint('// validate the input')).toBe(tokenFingerprint('// validate input'));
		expect(tokenFingerprint('throw new Error("missing name")')).toBe(
			tokenFingerprint('throw new Error("missing label")'),
		);
		expect(tokenFingerprint('if (!parsed.name) {')).not.toBe(tokenFingerprint('if (!parsed.label) {'));
		expect(tokenFingerprint('a = 1 + 2')).toBe(tokenFingerprint('  a = 1 + 2  '));
	});

	it('counts a string-content-only line change as equal in the diff', () => {
		const file = [
			'function load(path) {',
			'  const raw = read(path);',
			'  if (!raw) throw new Error("empty");',
			'  return raw;',
			'}',
		].join('\n');
		const oldText = [
			'function load(path) {',
			'  const raw = read(path);',
			'  if (!raw) throw new Error("missing");',
			'  return raw;',
		].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(1, 5);
		expect(result!.best.startLine).toBe(0);
	});
});

describe('anchor-seeded candidate starts', () => {
	it('matches a block whose first line structurally differs, via middle-line anchors', () => {
		const file = [
			'export function load(path) {',
			'  const raw = read(path);',
			'  if (!raw) throw new Error("empty");',
			'  return raw;',
			'}',
			'',
			'export function normalize(input) {',
			'  const raw = read(input);',
			'  if (!raw) throw new Error("empty");',
			'  return raw;',
			'}',
		].join('\n');
		const oldText = [
			'export function loadAlt(path) {',
			'  const raw = read(path);',
			'  if (!raw) throw new Error("empty");',
			'  return raw;',
			'}',
		].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.startLine).toBe(0);
		expect(result!.best.similarity).toBeCloseTo(0.8, 5);
	});

	it('falls back to the window scan when no line anchors exist', () => {
		const file = ['aaa', 'bbb', 'ccc', 'ddd', 'eee'].join('\n');
		const oldText = ['111', '222', '333', '444', '555'].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.similarity).toBeCloseTo(0, 5);
	});
});

describe('anchor span integrity', () => {
	it('does not truncate the span to a best-scoring sub-window when boundary lines drifted', () => {
		const file = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'].join('\n');
		const oldText = ['ALPHA', 'bravo', 'charlie', 'delta', 'echo', 'FOXTROT'].join('\n');

		const result = diffLines(oldText, file);

		expect(result).not.toBeNull();
		expect(result!.best.startLine).toBe(0);
		expect(result!.best.endLine).toBe(6);
		expect(result!.best.similarity).toBeCloseTo(4 / 6, 5);
	});
});
