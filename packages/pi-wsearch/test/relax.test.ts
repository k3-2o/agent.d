import { describe, expect, test } from 'bun:test';
import { relaxQuery } from '../src/tools';

describe('relaxQuery', () => {
	test('drops query-fluff wholesale before technical terms (identifiers survive)', () => {
		expect(relaxQuery('pgvector halfvec indexing guide')).toBe('pgvector halfvec indexing');
		expect(relaxQuery('how to fix postgres vacuum')).toBe('postgres vacuum');
		expect(relaxQuery('rust vs go benchmark')).toBe('rust go benchmark');
		expect(relaxQuery('CVE-2026-1234 exploitation example')).toBe('CVE-2026-1234 exploitation');
		expect(relaxQuery('node.js streams best practices')).toBe('node.js streams practices');
		expect(relaxQuery('react-18 suspense example')).toBe('react-18 suspense');
	});

	test('operators stripped before any term dropping', () => {
		expect(relaxQuery('pgvector indexing site:github.com')).toBe('pgvector indexing');
	});

	test('single-word or all-identifier queries return empty (no retry)', () => {
		expect(relaxQuery('pgvector')).toBe('');
		expect(relaxQuery('CVE-2026-1234')).toBe('');
	});

	test('exhausted query returns empty', () => {
		expect(relaxQuery('best guide example')).toBe('');
	});
});
