import { describe, expect, test } from 'bun:test';
import { fuse, diversifyByHost, queryTermCoverage, coverageLow, selectSearchResults, type FusedHit } from '../src/fuse';
import { isJunk, normalizeUrl } from '../src/urls';

function mkHit(url: string, engine: string, title = url, snippet = 's'): FusedHit {
	const h: FusedHit = {
		title,
		url,
		snippet,
		engines: [engine],
		engineRanks: [{ engine, rank: 1 }],
		rrfScore: 0.1,
		finalScore: 0.5,
		junk: false,
	};
	return h;
}
describe('fuse', () => {
	test('queryTermCoverage: full coverage, partial, and none', () => {
		const hits = [
			{ title: 'pgvector configuration options', snippet: 'how to set up pgvector indexes' },
			{ title: 'postgres extension setup', snippet: 'ivfflat and hnsw index types' },
		];
		expect(queryTermCoverage(hits, 'pgvector configuration options')).toBe(1);
		expect(queryTermCoverage(hits, 'pgvector hnsw configuration')).toBe(1);
		expect(queryTermCoverage(hits, 'pgvector walrus retirement plan')).toBeLessThan(1);
		expect(queryTermCoverage(hits, 'pinecone weaviate comparison')).toBe(0);
		expect(queryTermCoverage(hits, 'pgvector the-and-or-of')).toBe(1);
		expect(queryTermCoverage([], 'pgvector setup')).toBe(0);
		expect(queryTermCoverage(hits, 'and the or')).toBe(1);
	});

	test('isJunk: mirror laundries die with their primaries; legit paths pass', () => {
		expect(isJunk('https://x.com/badlogicgames/status/123')).toBe(true);
		expect(isJunk('https://twiscan.com/en/x/badlogicgames/123')).toBe(true);
		expect(isJunk('https://twstalker.com/badlogicgames')).toBe(true);
		expect(isJunk('https://unrollnow.com/status/2106650925721100477')).toBe(true);
		expect(isJunk('https://threadreaderapp.com/thread/2106650925721100477.html')).toBe(true);
		expect(isJunk('https://nitter.net/badlogicgames/status/123')).toBe(true);
		expect(isJunk('https://twsn-mirror.example/status/123456789')).toBe(true);
		expect(isJunk('https://news.ycombinator.com/item?id=49925969')).toBe(false);
		expect(isJunk('https://github.com/earendil-works/pi/issues/1')).toBe(false);
		expect(isJunk('https://earendil.com/posts/pi-durable/')).toBe(false);
		expect(isJunk('https://downdetector.com/status/github')).toBe(false);
		expect(isJunk('https://arxiv.org/abs/2401.15884')).toBe(false);
		expect(isJunk('https://medium.com/@user/status-updates-are-not-numbers')).toBe(false);
	});
	test('dedupes normalized URLs across engines and merges engine lists', () => {
		const outcomes = [
			{
				engine: 'serper',
				hits: [mkHit('https://Example.com/a?utm_source=x', 'serper')],
				latencyMs: 1,
			},
			{ engine: 'tavily', hits: [mkHit('https://example.com/a', 'tavily')], latencyMs: 1 },
			{ engine: 'exa', hits: [mkHit('https://arxiv.org/abs/2401.15884', 'exa')], latencyMs: 1 },
		];
		const fused = fuse(outcomes);
		expect(fused.length).toBe(2);
		const merged = fused.find((r) => normalizeUrl(r.url) === 'https://example.com/a');
		expect(merged).toBeDefined();
		expect(merged!.engines.toSorted()).toEqual(['serper', 'tavily']);
	});
	test('fuse keeps per-engine placement (engineRanks) sorted by rank', () => {
		const outcomes = [
			{ engine: 'serper', hits: [mkHit('https://example.com/x', 'serper', 't', 's')], latencyMs: 1 },
			{ engine: 'exa', hits: [mkHit('https://example.com/x', 'exa', 't', 's')], latencyMs: 1 },
			{ engine: 'you', hits: [mkHit('https://example.com/x', 'you', 't', 's')], latencyMs: 1 },
		];
		const fused = fuse(outcomes);
		expect(fused).toHaveLength(1);
		expect(fused[0].engineRanks).toEqual([
			{ engine: 'serper', rank: 1 },
			{ engine: 'exa', rank: 1 },
			{ engine: 'you', rank: 1 },
		]);
	});
	test('near-duplicate collapse merges engineRanks keeping the best rank per engine', () => {
		// same title across different URLs: the collapse path, not exact dedupe
		const outcomes = [
			{
				engine: 'serper',
				hits: [
					mkHit('https://example.com/a', 'serper', 'SQLite 3.49 Released with New Enhancements', 's1'),
					mkHit('https://example.com/b', 'serper', 'SQLite 3.49 Released with New Enhancements', 's2'),
				],
				latencyMs: 1,
			},
			{
				engine: 'exa',
				hits: [mkHit('https://example.com/c', 'exa', 'SQLite 3.49 Released with New Enhancements', 's3')],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		expect(fused).toHaveLength(1);
		expect(fused[0].engines).toEqual(['serper', 'exa']);
		expect(fused[0].engineRanks).toEqual([
			{ engine: 'serper', rank: 1 },
			{ engine: 'exa', rank: 1 },
		]);
	});
	test('strips tracking params in normalizeUrl', () => {
		expect(normalizeUrl('https://a.com/x?utm_source=1&id=2#frag')).toBe('https://a.com/x?id=2');
	});
	test('normalizeUrl keeps scheme+port and sorts query keys', () => {
		expect(normalizeUrl('https://x.com/a?b=2&a=1')).toBe('https://x.com/a?a=1&b=2');
		expect(normalizeUrl('http://x.com/a')).not.toBe(normalizeUrl('https://x.com/a'));
		expect(normalizeUrl('https://x.com:8443/a')).toBe('https://x.com:8443/a');
		expect(normalizeUrl('https://www.x.com/a')).toBe('https://x.com/a');
	});
	test('normalizeUrl preserves path CASE (case-sensitive hosts are different resources)', () => {
		expect(normalizeUrl('https://x.com/README.md')).toBe('https://x.com/README.md');
		expect(normalizeUrl('https://x.com/readme.md')).toBe('https://x.com/readme.md');
		expect(normalizeUrl('https://x.com/README.md')).not.toBe(normalizeUrl('https://x.com/readme.md'));
	});
	test('normalizeUrl preserves query ENCODING (a%2Fb is not a/b)', () => {
		expect(normalizeUrl('https://x.com/search?q=a%2Fb')).toBe('https://x.com/search?q=a%2Fb');
		expect(normalizeUrl('https://x.com/search?q=a/b')).toBe('https://x.com/search?q=a/b');
		expect(normalizeUrl('https://x.com/search?q=a%2Fb')).not.toBe(normalizeUrl('https://x.com/search?q=a/b'));
	});
	test('junk downranking sinks score', () => {
		const outcomes = [
			{ engine: 'serper', hits: [mkHit('https://example.com/real', 'serper')], latencyMs: 1 },
			{ engine: 'tavily', hits: [mkHit('https://quora.com/fake', 'tavily')], latencyMs: 1 },
			{ engine: 'exa', hits: [], latencyMs: 1 },
		];
		const fused = fuse(outcomes);
		expect(fused[0].url === 'https://example.com/real' || fused[0].url.includes('example.com')).toBe(true);
	});
	test('rank position dominates: a #1 hit beats a lower-ranked one at equal agreement', () => {
		// url A is #1 in engine a; url B is #1 in engines b,c — B may win (2 engines),
		// but within one engine, rank 1 must outrank rank 8
		const outcomes = [
			{
				engine: 'a',
				hits: [
					mkHit('https://top.com/a', 'a'),
					...Array.from({ length: 7 }, (_, i) => mkHit(`https://filler${i}.com/x`, 'a')),
					mkHit('https://low.com/z', 'a'),
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		expect(fused[0].url).toBe('https://top.com/a');
		expect(fused[fused.length - 1].url).toBe('https://low.com/z');
		expect(fused[0].finalScore).toBeGreaterThan(fused[fused.length - 1].finalScore);
	});
	test('consensus is a bounded tiebreak, not a multiplier', () => {
		// A URL ranked #1 by ONE engine should beat a URL ranked #9 by ONE engine,
		// and the per-engine agreement bonus must stay tiny (a nudge, not a swing).
		const outcomes = [
			{
				engine: 'a',
				hits: [
					mkHit('https://perfect.com/x', 'a'),
					...Array.from({ length: 7 }, (_, i) => mkHit(`https://f${i}.com/a`, 'a')),
					mkHit('https://low.com/z', 'a'),
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		const perfect = fused.find((r) => r.url.includes('perfect.com'))!;
		const low = fused.find((r) => r.url.includes('low.com'))!;
		expect(perfect.finalScore).toBeGreaterThan(low.finalScore);
		// the agreement term is a negligible share of the total (< 25%)
		const consensusPart = perfect.finalScore - perfect.rrfScore;
		expect(consensusPart / perfect.finalScore).toBeLessThan(0.25);
	});
	test('merges the most informative snippet across engines', () => {
		const outcomes = [
			{ engine: 'a', hits: [{ title: '', url: 'https://x.com/p', snippet: 'short', engine: 'a' }], latencyMs: 1 },
			{
				engine: 'b',
				hits: [
					{
						title: 'Real Title',
						url: 'https://x.com/p',
						snippet: 'a much longer and more useful snippet',
						engine: 'b',
					},
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		expect(fused[0].snippet).toBe('a much longer and more useful snippet');
		expect(fused[0].title).toBe('Real Title');
	});
	test('selectSearchResults filters junk and diversifies before applying the result limit', () => {
		const hits = [
			{ ...mkHit('https://junk.com/x', 'a'), junk: true },
			mkHit('https://same.com/a', 'a'),
			mkHit('https://same.com/b', 'a'),
			mkHit('https://same.com/c', 'a'),
			mkHit('https://other.com/d', 'a'),
		];

		const result = selectSearchResults(hits, 'same other', 3);

		expect(result.hits.map((hit) => hit.url)).toEqual([
			'https://same.com/a',
			'https://same.com/b',
			'https://other.com/d',
		]);
		expect(result.coverageLow).toEqual([false, false, false]);
	});

	test('selectSearchResults limits results and aligns coverage flags with them', () => {
		const hits = [
			mkHit('https://relevant.com/a', 'a', 'pgvector halfvec indexing guide'),
			mkHit('https://unrelated.com/b', 'a', 'A general database guide'),
			mkHit('https://third.com/c', 'a', 'Another general database guide'),
		];

		const result = selectSearchResults(hits, 'pgvector halfvec indexing', 2);

		expect(result.hits.map((hit) => hit.url)).toEqual(['https://relevant.com/a', 'https://unrelated.com/b']);
		expect(result.coverageLow).toEqual([false, true]);
	});

	test('selectSearchResults preserves empty coverage flags without a query', () => {
		const result = selectSearchResults([mkHit('https://example.com/', 'a')], '', 5);

		expect(result.hits).toHaveLength(1);
		expect(result.coverageLow).toEqual([]);
	});

	test('selectSearchResults returns no hits when every result is junk', () => {
		const hits = [{ ...mkHit('https://junk.com/x', 'a'), junk: true }];

		expect(selectSearchResults(hits, 'pgvector', 5).hits).toEqual([]);
	});

	test('diversifyByHost caps results per host', () => {
		const hits = ['a', 'b', 'c', 'd'].map((p, i) => ({
			...mkHit(`https://same.com/${p}`, 'a'),
			engines: ['a'],
			rrfScore: 1 - i * 0.1,
			finalScore: 1 - i * 0.1,
			junk: false,
		}));
		const out = diversifyByHost(hits, 2);
		expect(out.length).toBe(2);
		// a second host gets through
		const mixed = [
			...hits,
			{ ...mkHit('https://other.com/x', 'a'), engines: ['a'], rrfScore: 0.1, finalScore: 0.1, junk: false },
		];
		expect(diversifyByHost(mixed as any, 2).some((h) => h.url.includes('other.com'))).toBe(true);
	});
	test('no query-term scoring: RRF order decides even when one hit matches the query verbatim', () => {
		const outcomes = [
			{
				engine: 'a',
				hits: [
					mkHit('https://a.com/generic', 'a', 'A generic post about databases', 's'),
					mkHit('https://b.com/exact', 'a', 'pgvector halfvec indexing guide', 's'),
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		// both rank 1 from a single engine: pure RRF keeps insertion order,
		// regardless of which title contains the query terms
		expect(fused[0].url).toBe('https://a.com/generic');
		for (const h of fused) expect(h.finalScore).toBe(h.rrfScore);
	});
	test('near-duplicate titles collapse into one result and merge engines', () => {
		const outcomes = [
			{
				engine: 'a',
				hits: [mkHit('https://news.example.com/sqlite-release', 'a', 'SQLite 3.49 Released with New Enhancements')],
				latencyMs: 1,
			},
			{
				engine: 'b',
				hits: [mkHit('https://mirror.example.org/sqlite-3.49', 'b', 'SQLite 3.49 Released with New Enhancements')],
				latencyMs: 1,
			},
			{
				engine: 'c',
				hits: [mkHit('https://distinct.example.com/unrelated', 'c', 'A Completely Different Post About Rust')],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		expect(fused.length).toBe(2);
		const twin = fused.find((r) => r.url.includes('news.example.com') || r.url.includes('mirror.example.org'))!;
		expect(twin.engines).toContain('a');
		expect(twin.engines).toContain('b');
		expect(fused.some((r) => r.url.includes('distinct.example.com'))).toBe(true);
	});
	test('cross-host near-dup titles collapse; the kept hit keeps its pure RRF score', () => {
		const long = 'detailed snippet well over the thin threshold here';
		const outcomes = [
			{
				engine: 'a',
				hits: [
					mkHit('https://news.example.com/sqlite-release', 'a', 'SQLite 3.49 Released with New Enhancements', long),
					mkHit('https://distinct.example.com/unrelated', 'a', 'A Completely Different Post About Rust', long),
				],
				latencyMs: 1,
			},
			{
				engine: 'b',
				hits: [
					mkHit('https://mirror.example.org/sqlite-3.49', 'b', 'SQLite 3.49 Released with New Enhancements', long),
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		const twin = fused.find((r) => r.url.includes('news.example.com'))!;
		expect(twin.engines).toEqual(['a', 'b']);
		expect(twin.finalScore).toBe(twin.rrfScore);
	});
	test('same-host URL dedupe merges into one hit with both engines', () => {
		const long = 'detailed snippet well over the thin threshold here';
		const outcomes = [
			{
				engine: 'serper',
				hits: [mkHit('https://Example.com/a?utm_source=x', 'serper', 'Same Title Here', long)],
				latencyMs: 1,
			},
			{ engine: 'tavily', hits: [mkHit('https://example.com/a', 'tavily', 'Same Title Here', long)], latencyMs: 1 },
		];
		const fused = fuse(outcomes);
		expect(fused).toHaveLength(1);
		expect(fused[0].engines).toEqual(['serper', 'tavily']);
		expect(fused[0].finalScore).toBe(fused[0].rrfScore);
	});
	test('a near-dup ring collapses to one hit, not a scoring victim', () => {
		const title = 'Framework 16 Review Deep Dive';
		const long = 'detailed snippet well over the thin threshold here';
		const outcomes = [
			{
				engine: 'a',
				hits: [
					mkHit('https://one.example.com/review', 'a', title, long),
					mkHit('https://two.example.com/review', 'a', title, long),
					mkHit('https://three.example.com/review', 'a', title, long),
					mkHit('https://four.example.com/review', 'a', title, long),
					mkHit('https://clean.example.com/other', 'a', 'Unrelated Note On Circuit Design', long),
				],
				latencyMs: 1,
			},
		];
		const fused = fuse(outcomes);
		const ring = fused.find((r) => r.url.includes('one.example.com'))!;
		expect(fused.filter((r) => r.title === title)).toHaveLength(1);
		expect(ring.engines).toEqual(['a']);
		expect(ring.finalScore).toBe(ring.rrfScore);
	});
	test('one shared word repeated many times does NOT merge distinct pages', () => {
		// only 'guide' overlaps; the old occurrence-count Jaccard merged these
		// at >= 1.0. Bag semantics (dedupe both titles) keep jacc < 0.85.
		const outcomes = [
			{ engine: 'a', hits: [mkHit('https://a.example.com/x', 'a', 'SQLite Guide Guide Guide')], latencyMs: 1 },
			{ engine: 'b', hits: [mkHit('https://b.example.com/y', 'b', 'Rust Guide Guide Guide Guide')], latencyMs: 1 },
		];
		const fused = fuse(outcomes);
		expect(fused.length).toBe(2);
	});
	test('coverageLow flags stuffed winners: set covered, hit not', () => {
		const query = 'pgvector halfvec indexing';
		const long = 'detailed snippet well over the thin threshold here';
		const stuffed = { url: 'https://seo.example.com/stuffed', title: 'Everything You Ever Wanted', snippet: long };
		const real = { url: 'https://wiki.example.com/pgvector', title: 'pgvector halfvec indexing guide', snippet: long };
		const hits = [stuffed, real].map((h) => ({ ...h })) as any;
		expect(coverageLow(hits, query)).toEqual([true, false]);
		// stuffed page alone: the SET also fails coverage, so no differential => no flag
		expect(coverageLow([stuffed] as any, query)).toEqual([false]);
	});
	test('search drops engines that error or return nothing useful', async () => {
		const outcomes = [
			{ engine: 'dead', error: 'HTTP 500', hits: [] },
			{ engine: 'empty', hits: [] }, // exhausted: no error, nothing useful
			{
				engine: 'good',
				hits: [{ title: 'Hit', url: 'https://a.com/x', snippet: 'good' }],
			},
		];
		const f = fuse(outcomes);
		const engines = [...new Set(f.flatMap((r) => r.engines))];
		expect(engines).toEqual(['good']); // problem engines contribute nothing and are invisible
	});
	test('coverageLow is empty without a query', () => {
		expect(coverageLow([{ url: 'https://a.com/x', title: 't', snippet: 's' }] as any, '')).toEqual([]);
	});
});
