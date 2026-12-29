import { describe, expect, it } from 'bun:test';
import { diffLines } from '../src/domain/diff';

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
