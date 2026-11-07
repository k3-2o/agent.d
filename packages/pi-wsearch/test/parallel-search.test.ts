import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearDeadEngines, runEngines, type EngineOutcome } from '../src/engines';
import { getConfig, keyOrigins, keyStatus, PROVIDERS, resetConfigCache, sanitizeError, SPECS } from '../src/config';
import { fuse } from '../src/fuse';

const savedFetch = globalThis.fetch;
const savedSetTimeout = globalThis.setTimeout;
const KEY = 'parallel-test-key-00000000';
let tmpDir: string | undefined;

interface Call {
	url: string;
	init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal };
}

let calls: Call[] = [];

function stubFetch(handler: (call: Call) => Response | Promise<Response>): void {
	calls = [];
	globalThis.fetch = (async (input: unknown, init?: unknown) => {
		const call: Call = { url: String(input), init: (init ?? {}) as Call['init'] };
		calls.push(call);
		return handler(call);
	}) as typeof fetch;
}

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface ParallelSearchBody {
	search_queries: string[];
	mode: string;
	advanced_settings?: {
		max_results?: number;
		excerpt_settings?: { max_chars_per_result?: number };
		source_policy?: { include_domains: string[] };
	};
}

const searchBody = (call: Call): ParallelSearchBody => JSON.parse(call.init.body) as ParallelSearchBody;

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
	globalThis.fetch = savedFetch;
	globalThis.setTimeout = savedSetTimeout;
	clearDeadEngines();
	delete process.env.WSEARCH_CACHE_DIR;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

describe('parallel config plumbing', () => {
	test('provider catalog carries the parallel key spec and label', () => {
		const spec = SPECS.find((s) => s.id === 'parallel');
		expect(spec?.key).toBe('parallelKey');
		expect(spec?.envNames).toEqual(['PARALLEL_API_KEY', 'PARALLEL_KEY']);
		expect(PROVIDERS.find((p) => p.id === 'parallel')?.label).toBe('Parallel');
		expect(typeof keyStatus().parallel).toBe('boolean');
	});
	test('parallelKey loads from env and its alias; sanitizeError scrubs the key', () => {
		process.env.PARALLEL_KEY = KEY;
		resetConfigCache();
		expect(getConfig().parallelKey).toBe(KEY);
		expect(keyOrigins().parallel).toBe('env');
		const clean = sanitizeError(new Error(`boom with key ${KEY} inside`));
		expect(clean).not.toContain(KEY);
	});
});

describe('parallel search engine', () => {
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
		expect(outcomes[0]?.hits[0]?.engine).toBe('parallel');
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

	test('parallel alone still answers', async () => {
		withKey();
		stubFetch(() =>
			json({
				results: [
					{ url: 'https://p.example/1', title: 'One', excerpts: ['e'] },
					{ url: 'https://p.example/2', title: 'Two', excerpts: ['e'] },
				],
			}),
		);
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits.map((h) => h.engine)).toEqual(['parallel', 'parallel']);
		expect(outcomes[0]?.latencyMs).toBeGreaterThanOrEqual(0);
	});

	test('every request uses fast mode', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'q', engines: ['parallel'] });
		expect(searchBody(calls[0]!).mode).toBe('fast');
		expect(searchBody(calls[0]!).advanced_settings).toEqual({
			max_results: 8,
			excerpt_settings: { max_chars_per_result: 2000 },
		});
		expect(searchBody(calls[0]!)).not.toHaveProperty('excerpt_settings');
	});

	test('the query travels as one keyword query', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres connection pooling', engines: ['parallel'] });
		expect(searchBody(calls[0]!).search_queries).toEqual(['postgres connection pooling']);
	});

	test('at most 8 results are kept', async () => {
		withKey();
		const many = Array.from({ length: 15 }, (_, i) => ({
			url: `https://p.example/${i}`,
			title: `T${i}`,
			excerpts: ['e'],
		}));
		stubFetch(() => json({ results: many }));
		const outcomes = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(outcomes[0]?.hits).toHaveLength(8);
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
		expect(searchBody(calls[0]!).advanced_settings?.source_policy).toEqual({ include_domains: ['postgresql.org'] });
		expect(searchBody(calls[0]!).search_queries).toEqual(['postgres docs']);
		expect(searchBody(calls[0]!)).not.toHaveProperty('source_policy');
	});

	test('parallel hits merge with hits from other engines', async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://shared.example/a', title: 'Shared', excerpts: ['e'] }] }));
		const [outcome] = await runEngines({ query: 'q', engines: ['parallel'] });
		const other: EngineOutcome = {
			engine: 'tavily',
			hits: [{ title: 'Shared', url: 'https://shared.example/a', snippet: 's', engine: 'tavily' }],
			latencyMs: 1,
		};
		const fused = fuse([outcome!, other], { query: 'q' });
		expect(fused).toHaveLength(1);
		expect([...fused[0]!.engines].sort()).toEqual(['parallel', 'tavily']);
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

	test('HTTP 403 bans parallel for the session', async () => {
		withKey();
		stubFetch(() => json({ error: { message: 'forbidden' } }, 403));
		const first = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(first[0]?.error).toMatch(/HTTP 403/);
		expect(calls).toHaveLength(1);
		const second = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(second[0]?.error).toMatch(/temporarily unavailable/i);
		expect(calls).toHaveLength(1);
	});

	test('a login or logout clears the ban', async () => {
		withKey();
		stubFetch(() => json({}, 403));
		await runEngines({ query: 'q', engines: ['parallel'] });
		clearDeadEngines();
		await runEngines({ query: 'q', engines: ['parallel'] });
		expect(calls).toHaveLength(2);
	});

	test('HTTP 500 surfaces without banning', async () => {
		withKey();
		stubFetch(() => json({}, 500));
		const first = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(first[0]?.error).toMatch(/HTTP 500/);
		const second = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(second[0]?.hits ?? second[0]?.error).toBeDefined();
		expect(calls).toHaveLength(2);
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

	test('a slow request fails after the engine timeout without banning', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		resetConfigCache();
		globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) =>
			savedSetTimeout(fn, Math.min(ms ?? 0, 50), ...rest)) as typeof setTimeout;
		stubFetch((call) => (call.url.includes('tinyfish') ? json({ results: [] }) : abortAwareHang()(call)));
		const t0 = Date.now();
		const outcomes = await runEngines({ query: 'q', engines: ['parallel', 'tinyfish'] });
		expect(Date.now() - t0).toBeLessThan(3000);
		const parallelOutcome = outcomes.find((o) => o.engine === 'parallel');
		const tinyfishOutcome = outcomes.find((o) => o.engine === 'tinyfish');
		expect(parallelOutcome?.error).toMatch(/engine timeout/);
		expect(tinyfishOutcome?.error).toBeUndefined();
		expect(calls.length).toBeGreaterThanOrEqual(1);
		stubFetch(() => json({ results: [{ url: 'https://p.example/a', title: 'A', excerpts: ['e'] }] }));
		const after = await runEngines({ query: 'q', engines: ['parallel'] });
		expect(after[0]?.hits).toHaveLength(1);
	});
});
