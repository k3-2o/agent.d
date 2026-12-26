import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearDeadEngines, runEngines, type EngineOutcome } from '../src/engines';
import { resetConfigCache } from '../src/config';
import { fuse } from '../src/fuse';
import { interceptFetch, json, type FetchCall } from './helpers/fetch-stub';

const savedSetTimeout = globalThis.setTimeout;
const KEY = 'parallel-test-key-00000000';
let tmpDir: string | undefined;

type Call = FetchCall;

let calls: Call[] = [];

let installed: () => void = () => {};

function stubFetch(handler: (call: Call) => Response | Promise<Response>): void {
	installed();
	const intercepted = interceptFetch((call) => handler(call));
	calls = intercepted.calls;
	installed = intercepted.restore;
}

interface ParallelSearchBody {
	search_queries: string[];
	mode: string;
	advanced_settings?: {
		max_results?: number;
		excerpt_settings?: { max_chars_per_result?: number };
		source_policy?: { include_domains: string[] };
	};
}

const searchBody = (call: Call): ParallelSearchBody => JSON.parse(call.init.body as string) as ParallelSearchBody;

function withKey(): void {
	process.env.PARALLEL_API_KEY = KEY;
	resetConfigCache();
}

function abortAwareHang(): (call: Call) => Promise<Response> {
	return (call: Call) =>
		new Promise<Response>((_resolve, reject) => {
			const sig = call.init.signal;
			if (sig?.aborted) reject(sig.reason ?? new Error('aborted'));
			else sig?.addEventListener('abort', () => reject(sig.reason ?? new Error('aborted')), { once: true });
		});
}

beforeEach(() => {
	clearDeadEngines();
	tmpDir = mkdtempSync(join(tmpdir(), 'pi-wsearch-pl-'));
	process.env.WSEARCH_CACHE_DIR = tmpDir;
	delete process.env.PARALLEL_API_KEY;
	delete process.env.PARALLEL_KEY;
	delete process.env.TINYFISH_API_KEY;
	delete process.env.WSEARCH_ENGINES;
	delete process.env.WSEARCH_FETCH_CHAIN;
	resetConfigCache();
});

afterEach(() => {
	installed();
	globalThis.setTimeout = savedSetTimeout;
	clearDeadEngines();
	delete process.env.WSEARCH_CACHE_DIR;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

describe('parallel search engine', () => {
	test('request body matches the documented contract', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres connection pooling', engines: ['parallel'] });
		expect(searchBody(calls[0])).toEqual({
			search_queries: ['postgres connection pooling'],
			mode: 'fast',
			advanced_settings: { max_results: 8, excerpt_settings: { max_chars_per_result: 2000 } },
		});
	});

	test('parallel runs when its key is set', async () => {
		withKey();
		stubFetch(() =>
			json({
				results: [
					{ url: 'https://p.example/a', title: 'A', publish_date: '2026-11-01', excerpts: ['first', 'second'] },
				],
			}),
		);
		const outcomes = await runEngines({ query: 'postgres connection pooling', engines: ['parallel'] });
		expect(outcomes).toHaveLength(1);
		expect(calls[0]?.url).toBe('https://api.parallel.ai/v1/search');
		expect(outcomes[0]?.engine).toBe('parallel');
	});

	test('parallel is skipped when its key is missing', async () => {
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({});
		});
		const outcomes = await runEngines({ query: 'x', engines: ['parallel'] });
		expect(hit).toBe(0);
		expect(outcomes[0]?.error).toMatch(/no configured engines match.*parallel/);
	});

	test('response maps to hits: cap, joined excerpts, date presence', async () => {
		withKey();
		const many = Array.from({ length: 15 }, (_, i) => ({
			url: `https://p.example/${i}`,
			title: `T${i}`,
			excerpts: [`e${i}`],
			...(i === 0 ? { publish_date: '2026-11-01' } : {}),
		}));
		stubFetch(() => json({ results: many }));
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits).toHaveLength(8);
		expect(outcomes[0]?.hits[0]?.snippet).toBe('e0');
		expect(outcomes[0]?.hits[0]?.date).toBe('2026-11-01');
		expect(outcomes[0]?.hits[1]).not.toHaveProperty('date');
	});

	test("a hit's snippet is its excerpts joined with a space", async () => {
		withKey();
		stubFetch(() =>
			json({ results: [{ url: 'https://p.example/a', title: 'A', excerpts: ['first part', 'second part'] }] }),
		);
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits[0]?.snippet).toBe('first part second part');
	});

	test('publish_date becomes the hit date', async () => {
		withKey();
		stubFetch(() =>
			json({ results: [{ url: 'https://p.example/a', title: 'A', publish_date: '2026-11-01', excerpts: [] }] }),
		);
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits[0]?.date).toBe('2026-11-01');
	});

	test('a result without publish_date shows no date', async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://p.example/a', title: 'A', excerpts: [] }] }));
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits[0]).not.toHaveProperty('date');
	});

	test('site: becomes a native include filter', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres docs site:postgresql.org', engines: ['parallel'] });
		expect(searchBody(calls[0]).advanced_settings?.source_policy).toEqual({ include_domains: ['postgresql.org'] });
		expect(searchBody(calls[0]).search_queries).toEqual(['postgres docs']);
		expect(searchBody(calls[0])).not.toHaveProperty('source_policy');
	});

	test('parallel hits merge with hits from other engines', async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://shared.example/a', title: 'Shared', excerpts: ['e'] }] }));
		const [outcome] = await runEngines({ query: 'q', engines: ['parallel'] });
		const other: EngineOutcome = {
			engine: 'tavily',
			hits: [{ title: 'Shared', url: 'https://shared.example/a', snippet: 's' }],
		};
		const fused = fuse([outcome, other]);
		expect(fused).toHaveLength(1);
		expect([...fused[0].engines].toSorted()).toEqual(['parallel', 'tavily']);
	});

	test('WSEARCH_ENGINES can select parallel alone', async () => {
		withKey();
		process.env.WSEARCH_ENGINES = 'parallel';
		resetConfigCache();
		stubFetch(() => json({ results: [{ url: 'https://p.example/a', title: 'A', excerpts: ['e'] }] }));
		const outcomes = await runEngines({ query: 'q' });
		expect(outcomes.map((o) => o.engine)).toEqual(['parallel']);
	});

	test('an empty results list contributes no hits', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits).toEqual([]);
		expect(outcomes[0]?.error).toBeUndefined();
	});

	test('an abort during the request throws and does not ban', async () => {
		withKey();
		stubFetch(abortAwareHang());
		const ctrl = new AbortController();
		ctrl.abort(new Error('user interrupt'));
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'], signal: ctrl.signal });
		expect(outcomes[0]?.error).toMatch(/abort|interrupt/i);
		expect(calls).toHaveLength(1);
		stubFetch(() => json({ results: [{ url: 'https://p.example/a', title: 'A', excerpts: ['e'] }] }));
		const again = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(again[0]?.hits).toHaveLength(1);
	});
});
