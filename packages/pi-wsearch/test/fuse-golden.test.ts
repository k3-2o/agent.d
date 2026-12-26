import { describe, expect, test } from 'bun:test';
import { fuse } from '../src/fuse';
import type { EngineOutcome } from '../src/engines';

const mkOutcome = (engine: string, urls: string[]): EngineOutcome => ({
	engine,
	hits: urls.map((u) => ({ url: u, title: `T${u.slice(-1)}`, snippet: 's' })),
});

describe('RRF golden ordering', () => {
	test('finalScore is the pure RRF sum, k=60, no adjustments', () => {
		const outcomes = [
			mkOutcome('a', ['https://x.com/1', 'https://x.com/2']),
			mkOutcome('b', ['https://x.com/2', 'https://x.com/1']),
			mkOutcome('c', ['https://x.com/3']),
		];
		const fused = fuse(outcomes);
		const byUrl = new Map(fused.map((h) => [h.url, h]));
		// /1: ranks 1(a)+2(b) → 1/61 + 1/62; /2: ranks 2(a)+1(b) → same sum
		const both = (1 / 61 + 1 / 62).toFixed(6);
		expect(byUrl.get('https://x.com/1')?.finalScore.toFixed(6)).toBe(both);
		expect(byUrl.get('https://x.com/2')?.finalScore.toFixed(6)).toBe(both);
		expect(byUrl.get('https://x.com/3')?.finalScore.toFixed(6)).toBe((1 / 61).toFixed(6));
		for (const h of fused) expect(h.finalScore).toBe(h.rrfScore);
	});

	test('two-engine agreement outranks a single top rank', () => {
		const outcomes = [
			mkOutcome('a', ['https://solo.com/a', 'https://pair.com/x']),
			mkOutcome('b', ['https://pair.com/x']),
		];
		const fused = fuse(outcomes);
		expect(fused[0].url).toBe('https://pair.com/x');
	});

	test('ordering is stable: equal RRF sums keep insertion order', () => {
		const outcomes = [
			mkOutcome('a', ['https://p.com/1', 'https://q.com/2']),
			mkOutcome('b', ['https://q.com/2', 'https://p.com/1']),
		];
		const fused = fuse(outcomes);
		expect(fused[0].url).toBe('https://p.com/1');
	});
});
