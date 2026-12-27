import { describe, expect, test } from 'bun:test';
import { relaxQuery } from '../src/tools';

describe('relaxQuery', () => {
	test('with results evidence: drops the first query word absent from result text', () => {
		const corpus = 'pgvector halfvec indexing deep dive into vector indexes and HNSW';
		expect(relaxQuery('pgvector halfvec indexing guide', corpus)).toBe('pgvector halfvec indexing');
		expect(relaxQuery('best pgvector halfvec indexing', corpus)).toBe('pgvector halfvec indexing');
		const rust = 'rust async runtime comparisons and tokio deep dive';
		expect(relaxQuery('rust vs go benchmark', rust)).toBe('rust go benchmark');
	});

	test('zero results: drops the first non-identifier word', () => {
		expect(relaxQuery('best rust async runtime benchmarks 2026', '')).toBe('rust async runtime benchmarks 2026');
		expect(relaxQuery('rust vs go benchmark', '')).toBe('rust go benchmark');
	});

	test('identifiers (digits, dots, long tokens) are never dropped', () => {
		expect(relaxQuery('CVE-2026-1234 exploitation example', '')).toBe('CVE-2026-1234 exploitation');
		expect(relaxQuery('node.js streams best practices', '')).toBe('node.js streams practices');
	});

	test('operators stripped first; 2-word remainder cannot relax further', () => {
		expect(relaxQuery('pgvector indexing site:github.com', '')).toBe('');
	});

	test('single-word or all-identifier queries return empty (no retry)', () => {
		expect(relaxQuery('pgvector', '')).toBe('');
		expect(relaxQuery('CVE-2026-1234', '')).toBe('');
	});

	test('exhausted query: drops the first non-identifier until the 2-word floor', () => {
		expect(relaxQuery('best guide example', '')).toBe('guide example');
		expect(relaxQuery('best guide', '')).toBe('');
	});
});
