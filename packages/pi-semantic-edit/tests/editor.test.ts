import { describe, expect, it } from 'bun:test';
import { applyBlocks, resolveBlocks } from '../src/domain/editor';

function patch(path: string, oldText: string, newText: string) {
	return [{ path, oldText, newText }];
}

describe('resolveBlocks', () => {
	it('resolves exact matches with unique spans', () => {
		const blocks = patch('f.ts', 'let a = 1;', 'let a = 2;');
		const outcome = resolveBlocks('let a = 1;\nlet b = 2;', blocks, 'f.ts');
		expect(outcome.ok).toBe(true);
		expect(outcome.resolved).toHaveLength(1);
		expect(outcome.resolved![0].start).toBe(0);
		expect(outcome.resolved![0].match.passName).toBe('exact');
	});

	it('returns not-found with closest candidate when nothing matches', () => {
		const blocks = patch('f.ts', 'const wrong = 42;', 'const right = 1;');
		const outcome = resolveBlocks('const actual = 42;', blocks, 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('not-found');
		expect(outcome.error!.closestCandidate).toBeDefined();
		expect(outcome.error!.closestCandidate!.candidate).toContain('const actual = 42;');
	});

	it('not-found without any similar line has no candidate', () => {
		const blocks = patch('f.ts', 'zzz qqq www', 'replacement');
		const outcome = resolveBlocks('completely different content here', blocks, 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('not-found');
		expect(outcome.error!.closestCandidate).toBeUndefined();
	});

	it('returns ambiguous with line positions on duplicate actual text', () => {
		const content = 'function a() {}\n\nfunction b() {}\n\nfunction c() {}';

		const blocks = patch('f.ts', 'function', 'fn');
		const outcome = resolveBlocks(content, blocks, 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('ambiguous');
		expect(outcome.error!.linePositions).toEqual([1, 3, 5]);
	});

	it('rejects empty oldText', () => {
		const blocks = [{ path: 'f.ts', oldText: '', newText: 'x' }];
		const outcome = resolveBlocks('content', blocks, 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('validation');
	});

	it('refuses an anchor-only over-reach (matched lines below the fuzzy floor)', () => {
		const oldText = ['startAnchor();', 'mid 1', 'mid 2', 'endAnchor();'].join('\n');
		const content = ['startAnchor();', 'gap', 'gap', 'gap', 'gap', 'gap', 'gap', 'endAnchor();'].join('\n');
		const outcome = resolveBlocks(content, [{ path: 'f.ts', oldText, newText: 'x' }], 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('not-found');
	});

	it("does NOT flag a single-line query as disproportionate (passes can't over-reach)", () => {
		const outcome = resolveBlocks(
			Array.from({ length: 40 }, () => 'same();').join('\n'),
			[{ path: 'f.ts', oldText: 'same();', newText: 'other();' }],
			'f.ts',
		);
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('ambiguous');
	});

	it('replaceAll resolves EVERY occurrence of the matched text', () => {
		const content = 'a;\nkeep;\na;\na;';
		const outcome = resolveBlocks(content, [{ path: 'f.ts', oldText: 'a;', newText: 'b;', replaceAll: true }], 'f.ts');
		expect(outcome.ok).toBe(true);
		expect(outcome.resolved).toHaveLength(3);

		expect(outcome.resolved!.map((r) => content.slice(r.start, r.end))).toEqual(['a;', 'a;', 'a;']);
	});

	it('replaceAll on a unique match still resolves once and reports pass', () => {
		const outcome = resolveBlocks(
			'x = 1;',
			[{ path: 'f.ts', oldText: 'x = 1;', newText: 'x = 2;', replaceAll: true }],
			'f.ts',
		);
		expect(outcome.ok).toBe(true);
		expect(outcome.resolved).toHaveLength(1);
		expect(outcome.resolved![0].match.passName).toBe('exact');
	});

	it('rejects identical oldText and newText', () => {
		const blocks = patch('f.ts', 'same', 'same');
		const outcome = resolveBlocks('same here', blocks, 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('no-op');
	});

	it('resolves multiple blocks against the ORIGINAL content', () => {
		const blocks = [
			{ path: 'f.ts', oldText: 'first', newText: 'FIRST' },
			{ path: 'f.ts', oldText: 'second', newText: 'SECOND' },
		];
		const outcome = resolveBlocks('first\nsecond\nthird', blocks, 'f.ts');
		expect(outcome.ok).toBe(true);
		expect(outcome.resolved).toHaveLength(2);

		expect(outcome.resolved![1].start).toBe(6);
	});
});

describe('applyBlocks', () => {
	it('applies all blocks and reports match passes', () => {
		const blocks = [{ path: 'f.ts', oldText: 'let x = 1;', newText: 'let x = 2;' }];
		const result = applyBlocks('let x = 1;', blocks, 'f.ts');
		expect(result.ok).toBe(true);
		expect(result.content).toBe('let x = 2;');
		expect(result.matchPasses).toEqual(['exact']);
	});

	it('reports non-simple pass in matchPasses', () => {
		const blocks = patch('f.ts', 'let x = 1;', 'let x = 2;');
		const result = applyBlocks('let   x  =   1;', blocks, 'f.ts');
		expect(result.ok).toBe(true);
		expect(result.matchPasses[0]).toBe('normalized');
	});

	it('fails on overlapping edits', () => {
		const blocks = [
			{ path: 'f.ts', oldText: 'abc', newText: 'X' },
			{ path: 'f.ts', oldText: 'bcd', newText: 'Y' },
		];
		const result = applyBlocks('abcde', blocks, 'f.ts');
		expect(result.ok).toBe(false);
		expect(result.error!.kind).toBe('overlapping');
	});

	it('fails on no-op edits', () => {
		void patch('f.ts', 'same', 'same');

		const blocks2 = [{ path: 'f.ts', oldText: 'let  x = 1;', newText: 'let x = 1;' }];
		const result = applyBlocks('let x = 1;', blocks2, 'f.ts');
		expect(result.ok).toBe(false);
		expect(result.error!.kind).toBe('no-op');
	});

	it('applyBlocks replaceAll replaces all occurrences and counts replacements', () => {
		const result = applyBlocks(
			'const a = 1;\nconst b = a + a;\n',
			[{ path: 'f.ts', oldText: 'a', newText: 'item', replaceAll: true }],
			'f.ts',
		);
		expect(result.ok).toBe(true);
		expect(result.content).toBe('const item = 1;\nconst b = item + item;\n');
		expect(result.replacements).toBe(3);

		expect(result.matchPasses).toEqual(['replace_all', 'replace_all', 'replace_all']);
	});
});

describe('empty-file seeding', () => {
	it('inserts newText into an empty file via oldText ""', () => {
		const outcome = resolveBlocks('', [{ path: 'f.ts', oldText: '', newText: 'first\nsecond' }], 'f.ts');
		expect(outcome.ok).toBe(true);
		expect(outcome.resolved![0].start).toBe(0);
		expect(outcome.resolved![0].end).toBe(0);
		const applied = applyBlocks('', [{ path: 'f.ts', oldText: '', newText: 'first\nsecond' }], 'f.ts');
		expect(applied.ok).toBe(true);
		expect(applied.content).toBe('first\nsecond');
		expect(applied.matchPasses).toEqual(['exact']);
	});

	it('still rejects oldText "" when the file is not empty', () => {
		const outcome = resolveBlocks('has content\n', [{ path: 'f.ts', oldText: '', newText: 'x' }], 'f.ts');
		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('validation');
		expect(outcome.error!.message).toContain('not empty');
	});
});

describe('not-found hints from the diff engine', () => {
	it('reports the closest window with differing lines when the fuzzy bar is missed', () => {
		const yourLines = Array.from({ length: 20 }, (_, i) => `line ${i} = ${i};`);
		const fileLines = yourLines.map((l, i) => (i === 4 || i === 11 || i === 15 || i === 17 ? `line ${i} = DIFF;` : l));
		const content = fileLines.join('\n');
		const blocks = [{ path: 'f.ts', oldText: yourLines.join('\n'), newText: 'x' }];

		const outcome = resolveBlocks(content, blocks, 'f.ts');

		expect(outcome.ok).toBe(false);
		expect(outcome.error!.kind).toBe('not-found');
		expect(outcome.error!.closestCandidate).toBeDefined();
		expect(outcome.error!.closestCandidate!.similarity).toBeCloseTo(0.8, 5);
		expect(outcome.error!.closestCandidate!.lineDiffs!.length).toBeGreaterThan(0);
		expect(outcome.error!.closestCandidate!.lineDiffs![0].lineNumber).toBe(5);
	});
});

describe('no-op edits in a batch', () => {
	it('applies the meaningful edits and skips an identical edit in the same call', () => {
		const blocks = [
			{ path: 'f.ts', oldText: 'let a = 1;', newText: 'let a = 2;' },
			{ path: 'f.ts', oldText: 'let b = 3;', newText: 'let b = 3;' },
		];
		const result = applyBlocks('let a = 1;\nlet b = 3;', blocks, 'f.ts');
		expect(result.ok).toBe(true);
		expect((result as { content: string }).content).toBe('let a = 2;\nlet b = 3;');
	});

	it('refuses when every edit is a no-op', () => {
		const blocks = [{ path: 'f.ts', oldText: 'let b = 3;', newText: 'let b = 3;' }];
		const result = applyBlocks('let b = 3;', blocks, 'f.ts');
		expect(result.ok).toBe(false);
		expect((result as { error: { kind: string } }).error.kind).toBe('no-op');
	});
});
