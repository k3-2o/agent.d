import { describe, expect, test } from 'bun:test';
import { buildSearchText, wrapAll } from '../src/view';
import type { FusedHit } from '../src/fuse';

describe('wrapAll', () => {
	test('carries ANSI style across wrapped lines', () => {
		const styled = `\u001b[2m- heading text that is quite long and will definitely need to wrap at this narrower width for sure\u001b[22m`;
		const out = wrapAll(styled, 40).split('\n');
		expect(out.length).toBeGreaterThan(1);
		for (const l of out) expect(l).toContain('\u001b[2m');
	});

	test('keeps hanging indent for headed lines', () => {
		const out = wrapAll('## 5. ' + 'word '.repeat(30), 40).split('\n');
		expect(out.length).toBeGreaterThan(1);
		expect(out[1]).toMatch(/^ {6}\S/);
	});
});

function hit(url: string, title: string, over: Partial<FusedHit> = {}): FusedHit {
	return {
		url,
		title,
		snippet: 'snippet text',
		engines: ['serper'],
		engineRanks: [],
		rrfScore: 0,
		junk: false,
		...over,
	};
}

describe('buildSearchText layout', () => {
	test('lean header followed by result chapters, without a separate index', () => {
		const text = buildSearchText({
			hits: [
				hit('https://tokio.rs/', 'Tokio — An async runtime for Rust', {
					snippet: 'Event-driven, non-blocking I/O platform.',
					engines: ['serper', 'exa'],
					engineRanks: [
						{ engine: 'serper', rank: 1 },
						{ engine: 'exa', rank: 2 },
					],
				}),
				hit('https://async-rs.github.io/async-std/', 'async-std — A robust async runtime', {
					date: '3 days ago',
				}),
			],
			enginesUsed: ['serper', 'exa'],
			errored: [],
		});
		expect(text.split('\n')[0]).toBe('engines ✓ serper ✓ exa');
		expect(text).not.toContain('"');
		expect(text).not.toContain('—');
		expect(text).not.toContain('–');
		expect(text).not.toContain('\n 1. Tokio: An async runtime for Rust · tokio.rs');
		expect(text).not.toContain('\n 2. async-std: A robust async runtime · async-rs.github.io');
		const ch1 = text.indexOf('\n## 1. ');
		const ch2 = text.indexOf('\n## 2. ');
		expect(ch1).toBeGreaterThan(0);
		expect(ch2).toBeGreaterThan(ch1);
		expect(text).toContain('\n## 1. Tokio: An async runtime for Rust\n   https://tokio.rs/ ⇐ serper#1, exa#2\n');
		expect(text).toContain('\n## 2. async-std: A robust async runtime\n   https://async-rs.github.io/async-std/ · ');
		expect(text).toContain('   Event-driven, non-blocking I/O platform.\n');
	});

	test('relative date normalizes to ISO day', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A', { date: '3 days ago' })],
			enginesUsed: ['a'],
			errored: [],
		});
		const want = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
		expect(text).toContain(` · ${want}`);
	});

	test('engine failures stay inline on the dim header line', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A')],
			enginesUsed: ['a', 'b'],
			errored: [{ engine: 'tavily', error: 'HTTP 432: {"detail":{"error":"This request exceeds your plan' }],
		});
		const lines = text.split('\n');
		expect(lines[0]).toBe('engines ✓ a ✓ b ✗ tavily:432');
		expect(lines[2]).toMatch(/^## 1\./);
	});

	test('engine failure without a status gets a compact tag, raw detail stays in structuredContent', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A')],
			enginesUsed: ['a', 'b', 'c', 'd', 'e'],
			errored: [
				{ engine: 'b', error: '401 invalid key (long tail that gets cut)' },
				{ engine: 'c', error: 'TypeError: fetch failed' },
				{ engine: 'd', error: 'engine timeout timeout' },
				{ engine: 'e', error: 'SyntaxError: Unexpected token < in JSON' },
			],
		});
		const line = text.split('\n')[0];
		expect(line).toContain('✗ b:401');
		expect(line).toContain('✗ c:net');
		expect(line).toContain('✗ d:timeout');
		expect(line).toContain('✗ e:parse');
		expect(line).not.toContain('invalid key');
	});

	test('multiple failures stay inline on the one header line', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A')],
			enginesUsed: ['a'],
			errored: [
				{ engine: 'tavily', error: 'HTTP 432: nope' },
				{ engine: 'serper', error: 'HTTP 401: nope' },
			],
		});
		expect(text.split('\n')[0]).toBe('engines ✓ a ✗ tavily:432 ✗ serper:401');
	});

	test('retry note sits on the header with a middle dot', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A')],
			enginesUsed: ['a'],
			errored: [],
			retryNote: 'retried as "p"',
		});
		expect(text.startsWith('engines ✓ a · retried as "p"')).toBe(true);
	});

	test('no results: fatal error vs broaden-the-query', () => {
		const fatal = buildSearchText({
			hits: [],
			enginesUsed: [],
			errored: [],
			fatal: { engine: 'none', error: 'all providers down' },
		});
		expect(fatal).toBe('No results: all providers down\n');
		const broad = buildSearchText({ hits: [], enginesUsed: [], errored: [] });
		expect(broad).toBe('No results. Broaden the query.\n');
	});

	test('result chapter titles retain their title cap without a separate index', () => {
		const longTitle = 'R'.repeat(200);
		const text = buildSearchText(
			{
				hits: [hit('https://a.example/', longTitle)],
				enginesUsed: ['a'],
				errored: [],
			},
			240,
		);
		expect(text).not.toContain('\n 1. ');
		expect(text).toContain(`\n## 1. ${'R'.repeat(100)}…\n`);
	});

	test('long lines wrap with a hanging indent at the given width', () => {
		const longSnippet = `word${' long'.repeat(60)}`;
		const longUrl = `https://example.com/${'a/'.repeat(45)}tail`;
		const text = buildSearchText(
			{
				hits: [hit(longUrl, 'T'.repeat(100), { snippet: longSnippet })],
				enginesUsed: ['a'],
				errored: [],
			},
			76,
		);
		for (const l of text.split('\n')) expect(l.length).toBeLessThanOrEqual(76);
		expect(text).toContain('\n   word long long');
		expect(text).toMatch(/\n   https:\/\/example\.com\//);
	});

	test('wide wrap width lets long lines flow instead of boxing', () => {
		const longSnippet = 'word long '.repeat(15);
		const text = buildSearchText(
			{
				hits: [hit('https://a.example/', 'A', { snippet: longSnippet })],
				enginesUsed: ['a'],
				errored: [],
			},
			300,
		);
		const lines = text.split('\n');
		expect(lines.some((l) => l.length > 140)).toBe(true);
		expect(text).toContain('   word long word long word long');
	});

	test('no first-read tag anywhere: chapters, wrapping included', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'T '.repeat(40)), hit('https://b.example/', 'B')],
			enginesUsed: ['a'],
			errored: [],
		});
		expect(text).toContain('\n## 1. ');
		expect(text).toContain('\n## 2. B\n');
		expect(text).not.toContain('recommended first read');
	});

	test('single-engine evidence shows engine and rank', () => {
		const text = buildSearchText({
			hits: [hit('https://a.example/', 'A', { engineRanks: [{ engine: 'exa', rank: 3 }] })],
			enginesUsed: ['exa'],
			errored: [],
		});
		expect(text).toContain('⇐ exa#3');
		expect(text).not.toContain('unverified');
	});

	test('long result titles wrap into chapter continuation indents', () => {
		const text = buildSearchText(
			{
				hits: [
					hit('https://a.example/', 'A reasonably long page title about something', {
						engineRanks: [{ engine: 'exa', rank: 3 }],
					}),
				],
				enginesUsed: ['exa'],
				errored: [],
			},
			40,
		);
		const continuation = text.split('\n').find((l) => /^ {6,}\S/.test(l));
		expect(continuation).toBeDefined();
	});

	test('unparseable URL: no dangling separator', () => {
		const text = buildSearchText({ hits: [hit('not a url', 'Weird')], enginesUsed: ['a'], errored: [] });
		expect(text).toContain('\n## 1. Weird\n');
		expect(text).toContain('\n   not a url\n');
		expect(text).not.toContain(' · ');
	});

	test('snippet junk is scrubbed: escapes, headings, pipes, timecodes, counts', () => {
		const text = buildSearchText({
			hits: [
				hit('https://a.example/', 'A', {
					snippet: '## Oh-My-Pi: Harness?! 32:39\\ Live ()Mix (50+) | Dev | 30K • 1mo ago',
				}),
			],
			enginesUsed: ['a'],
			errored: [],
		});
		expect(text).not.toContain('\\');
		expect(text).not.toContain('32:39');
		expect(text).not.toContain('(50+)');
		expect(text).not.toContain('•');
		expect(text).not.toContain('|');
		expect(text).not.toContain('\n   ##');
		expect(text).toContain('Harness?! Live Mix Dev');
	});

	test('titles lose space-before-punctuation and wiki citation links', () => {
		const text = buildSearchText({
			hits: [
				hit('https://en.wikipedia.org/wiki/Pi_(AI_agent)', 'Pi (AI agent)', {
					snippet: '| Pi | |-| | Written in | TypeScript | [[11]](https://en.wikipedia.org/wiki/Pi_(AI_agent))',
				}),
				hit('https://reddit.com/r/x', 'Any thoughts about oh-my-pi coding agent ? : r/OnlyAICoding'),
			],
			enginesUsed: ['a'],
			errored: [],
		});
		expect(text).toContain('\n## 2. Any thoughts about oh-my-pi coding agent?: r/OnlyAICoding\n');
		expect(text).toContain('Pi Written in TypeScript');
		expect(text).not.toContain('[[11]]');
	});
});
