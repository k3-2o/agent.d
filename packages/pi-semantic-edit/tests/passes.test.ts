import { describe, expect, it } from 'bun:test';
import { normalizedFind, simpleFind } from '../src/domain/passes';

describe('simpleFind', () => {
	it('returns oldContent on contains', () => {
		expect(simpleFind('abc', 'b')).toBe('b');
	});
	it('null on miss', () => {
		expect(simpleFind('abc', 'z')).toBeNull();
	});
	it('empty needle matches (OpenDev parity)', () => {
		expect(simpleFind('abc', '')).toBe('');
	});
});

describe('normalizedFind', () => {
	it('matches trailing-space drift', () => {
		const original = 'a   \nb   \nc   \n';
		const old = 'a\nb\nc';
		expect(normalizedFind(original, old)).toBe('a   \nb   \nc   ');
	});

	it('all-blank query returns null', () => {
		expect(normalizedFind('a\nb', '   \n\t ')).toBeNull();
	});

	it('respects line boundaries (no partial line match)', () => {
		const original = 'ax\nbx';
		expect(normalizedFind(original, 'x')).toBeNull();
	});

	it('collapses whitespace runs per line', () => {
		const original = 'let   x  =   1;';
		expect(normalizedFind(original, 'let x = 1;')).toBe(original);
	});

	it('unescapes \\n, \\t, \\\\, \\", \\u005c\\u0027', () => {
		expect(normalizedFind('a\nb', 'a\\nb')).toBe('a\nb');
		expect(normalizedFind('a\tb', 'a\\tb')).toBe('a\tb');
		expect(normalizedFind('a\\b', 'a\\\\b')).toBe('a\\b');
		expect(normalizedFind('say "hi"', 'say \\"hi\\"')).toBe('say "hi"');
		expect(normalizedFind("it's", "it\\'s")).toBe("it's");
	});

	it('matches the full unescaped original', () => {
		const original = 'a\nb\na\nb';
		const old = 'a\\nb\\na\\nb';
		expect(normalizedFind(original, old)).toBe(original);
	});

	it('catches curly quotes, NBSP, dashes, and confusable homoglyphs', () => {
		expect(normalizedFind('name: "demo",', 'name: \u201cdemo\u201d,')).toBe('name: "demo",');
		expect(normalizedFind('a b', 'a\u00a0b')).toBe('a b');
		expect(normalizedFind('foo - bar', 'foo \u2014 bar')).toBe('foo - bar');
		expect(normalizedFind('d\u0430t\u0430', 'data')).toBe('d\u0430t\u0430');
		expect(normalizedFind('data', 'd\u0430t\u0430')).toBe('data');
	});

	it('returns null when nothing matches', () => {
		expect(normalizedFind('plain text', 'absent text')).toBeNull();
		expect(normalizedFind('zzz', '\u201cquote\u201d')).toBeNull();
		expect(normalizedFind('star', '\u0436tar')).toBeNull();
	});
});

describe('safety invariant: actual is always verbatim in original', () => {
	const passFns = [simpleFind, normalizedFind];

	it('every pass returns only text present in original', () => {
		const originals = [
			'fn test() {\n    let a = 1;\n    let b = 2;\n    let c = 3;\n}',
			'let   x  =   1;',
			'header\n  alpha\n  beta\nfooter',
			'a\nb\na\nb',
			'start\nmiddle\nend',
		];
		const queries = [
			'fn test() {\n    let a = 10;\n    let b = 20;\n    let c = 30;\n}',
			'let x = 1;',
			'  \n  alpha\n  beta\n  ',
			'a\\nb\\na\\nb',
			'start\nDIFFERENT\nend',
		];
		for (const fn of passFns) {
			for (let i = 0; i < originals.length; i++) {
				const actual = fn(originals[i], queries[i]);
				if (actual !== null) {
					expect(originals[i].includes(actual), `${fn.name} returned non-verbatim text`).toBe(true);
				}
			}
		}
	});
});

describe('normalizedFind escape artifacts', () => {
	it('unescapes a backslash before an escape-signal character like #', () => {
		const original = '#include <stdbool.h>\n#define MAX 100\n';
		expect(normalizedFind(original, '\\#include <stdbool.h>\n#define MAX 100')).toBe(
			'#include <stdbool.h>\n#define MAX 100',
		);
	});
});
