import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearDeadEngines, runEngines, type EngineOutcome } from '../src/engines';
import { getConfig, keyOrigins, keyStatus, PROVIDERS, resetConfigCache, sanitizeError, SPECS } from '../src/config';
import { fuse } from '../src/fuse';

const savedFetch = globalThis.fetch;
const savedSetTimeout = globalThis.setTimeout;
const KEY = 'keen_' + 'x'.repeat(30);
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

interface KeenableSearchBody {
	query: string;
	mode: string;
	max_results: number;
	snippet_max_length: number;
	disable_cards: boolean;
	site?: string;
}

const searchBody = (call: Call): KeenableSearchBody => JSON.parse(call.init.body) as KeenableSearchBody;

function withKey(): void {
	process.env.KEENABLE_API_KEY = KEY;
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
	tmpDir = mkdtempSync(join(tmpdir(), 'pi-wsearch-ke-'));
	process.env.WSEARCH_CACHE_DIR = tmpDir;
	delete process.env.KEENABLE_API_KEY;
	delete process.env.KEENABLE_KEY;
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
	delete process.env.TINYFISH_API_KEY;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

describe('keenable config plumbing', () => {
	test('provider catalog carries the keenable key spec and label', () => {
		const spec = SPECS.find((s) => s.id === 'keenable');
		expect(spec?.key).toBe('keenableKey');
		expect(spec?.envNames).toEqual(['KEENABLE_API_KEY', 'KEENABLE_KEY']);
		expect(PROVIDERS.find((p) => p.id === 'keenable')?.label).toBe('Keenable');
		expect(typeof keyStatus().keenable).toBe('boolean');
	});
	test('keenableKey loads from env and its alias; sanitizeError scrubs the key', () => {
		process.env.KEENABLE_KEY = KEY;
		resetConfigCache();
		expect(getConfig().keenableKey).toBe(KEY);
		expect(keyOrigins().keenable).toBe('env');
		const clean = sanitizeError(new Error(`boom with key ${KEY} inside`));
		expect(clean).not.toContain(KEY);
	});
	test('the key resolves from the wsearch env file alias', () => {
		writeFileSync(join(tmpDir!, 'env'), `KEENABLE_KEY=${KEY}\n`);
		resetConfigCache();
		expect(getConfig().keenableKey).toBe(KEY);
		expect(keyOrigins().keenable).toBe('wsearch');
	});
});

describe('keenable search engine', () => {
	test('keenable runs when its key is set', async () => {
		withKey();
		stubFetch(() =>
			json({
				results: [{ url: 'https://k.example/a', title: 'A', published_at: '2026-11-01T00:00:00Z', snippet: 'first' }],
			}),
		);
		const outcomes = await runEngines({ query: 'postgres connection pooling', engines: ['keenable'] });
		expect(outcomes).toHaveLength(1);
		expect(calls[0]?.url).toBe('https://api.keenable.ai/v1/search');
		expect(outcomes[0]?.engine).toBe('keenable');
		expect(outcomes[0]?.hits[0]?.engine).toBe('keenable');
	});

	test('keenable is skipped when its key is missing', async () => {
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({});
		});
		const outcomes = await runEngines({ query: 'x', engines: ['keenable'] });
		expect(hit).toBe(0);
		expect(outcomes[0]?.error).toMatch(/no configured engines match.*keenable/);
	});

	test('keenable alone still answers', async () => {
		withKey();
		stubFetch(() =>
			json({
				results: [
					{ url: 'https://k.example/1', title: 'One', snippet: 'e' },
					{ url: 'https://k.example/2', title: 'Two', snippet: 'e' },
				],
			}),
		);
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits.map((h) => h.engine)).toEqual(['keenable', 'keenable']);
		expect(outcomes[0]?.latencyMs).toBeGreaterThanOrEqual(0);
	});

	test('every request uses pro mode', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(searchBody(calls[0]!).mode).toBe('pro');
	});

	test('every request disables cards', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(searchBody(calls[0]!).disable_cards).toBe(true);
	});

	test('every request asks for 8 results and caps snippets at 2000', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(searchBody(calls[0]!).max_results).toBe(8);
		expect(searchBody(calls[0]!).snippet_max_length).toBe(2000);
	});

	test('the query travels as one keyword query', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres connection pooling', engines: ['keenable'] });
		expect(searchBody(calls[0]!).query).toBe('postgres connection pooling');
	});

	test('the request body is exactly the documented shape', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(Object.keys(searchBody(calls[0]!)).sort()).toEqual([
			'disable_cards',
			'max_results',
			'mode',
			'query',
			'snippet_max_length',
		]);
	});

	test('site: becomes the native site parameter', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres docs site:postgresql.org', engines: ['keenable'] });
		expect(searchBody(calls[0]!).site).toBe('postgresql.org');
		expect(searchBody(calls[0]!).query).toBe('postgres docs');
		expect(Object.keys(searchBody(calls[0]!)).sort()).toEqual([
			'disable_cards',
			'max_results',
			'mode',
			'query',
			'site',
			'snippet_max_length',
		]);
	});

	test('at most 8 results are kept', async () => {
		withKey();
		const many = Array.from({ length: 15 }, (_, i) => ({
			url: `https://k.example/${i}`,
			title: `T${i}`,
			snippet: 'e',
		}));
		stubFetch(() => json({ results: many }));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits).toHaveLength(8);
	});

	test("a hit's snippet is its snippet field", async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'first part' }] }));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits[0]?.snippet).toBe('first part');
	});

	test('published_at becomes the hit date', async () => {
		withKey();
		stubFetch(() =>
			json({ results: [{ url: 'https://k.example/a', title: 'A', published_at: '2026-11-01T00:00:00Z' }] }),
		);
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits[0]?.date).toBe('2026-11-01T00:00:00Z');
	});

	test('a result without published_at shows no date', async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A' }] }));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits[0]).not.toHaveProperty('date');
	});

	test('an empty results list contributes no hits', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits).toEqual([]);
		expect(outcomes[0]?.error).toBeUndefined();
	});

	test('keenable hits merge with hits from other engines', async () => {
		withKey();
		stubFetch(() => json({ results: [{ url: 'https://shared.example/a', title: 'Shared', snippet: 'e' }] }));
		const [outcome] = await runEngines({ query: 'q', engines: ['keenable'] });
		const other: EngineOutcome = {
			engine: 'tavily',
			hits: [{ title: 'Shared', url: 'https://shared.example/a', snippet: 's', engine: 'tavily' }],
			latencyMs: 1,
		};
		const fused = fuse([outcome!, other], { query: 'q' });
		expect(fused).toHaveLength(1);
		expect([...fused[0]!.engines].sort()).toEqual(['keenable', 'tavily']);
	});

	test('WSEARCH_ENGINES can select keenable alone', async () => {
		withKey();
		process.env.WSEARCH_ENGINES = 'keenable';
		resetConfigCache();
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] }));
		const outcomes = await runEngines({ query: 'q' });
		expect(outcomes.map((o) => o.engine)).toEqual(['keenable']);
	});

	test('HTTP 403 bans keenable for the session', async () => {
		withKey();
		stubFetch(() => json({ error: { message: 'forbidden' } }, 403));
		const first = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(first[0]?.error).toMatch(/HTTP 403/);
		expect(calls).toHaveLength(1);
		const second = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(second[0]?.error).toMatch(/temporarily unavailable/i);
		expect(calls).toHaveLength(1);
	});

	test('HTTP 402 bans keenable for the session and never retries', async () => {
		withKey();
		stubFetch(() => json({ error: 'out of credits', message: 'out of credits' }, 402));
		const first = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(first[0]?.error).toMatch(/HTTP 402/);
		expect(calls).toHaveLength(1);
		const second = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(second[0]?.error).toMatch(/temporarily unavailable/i);
		expect(calls).toHaveLength(1);
	});

	test('HTTP 429 surfaces without banning', async () => {
		withKey();
		stubFetch(() => json({}, 429));
		const first = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(first[0]?.error).toMatch(/HTTP 429/);
		const second = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(second[0]?.hits ?? second[0]?.error).toBeDefined();
		expect(calls).toHaveLength(2);
	});

	test('HTTP 500 surfaces without banning', async () => {
		withKey();
		stubFetch(() => json({}, 500));
		const first = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(first[0]?.error).toMatch(/HTTP 500/);
		const second = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(second[0]?.hits ?? second[0]?.error).toBeDefined();
		expect(calls).toHaveLength(2);
	});

	test('a login or logout clears the ban', async () => {
		withKey();
		stubFetch(() => json({}, 402));
		await runEngines({ query: 'q', engines: ['keenable'] });
		clearDeadEngines();
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(calls).toHaveLength(2);
	});

	test('a failed request sheds key material', async () => {
		withKey();
		stubFetch(() => json({ error: `boom ${KEY}` }, 500));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.error).toMatch(/HTTP 500/);
		expect(outcomes[0]?.error).not.toContain(KEY);
	});

	test('an abort during the request throws and does not ban', async () => {
		withKey();
		stubFetch(abortAwareHang());
		const ctrl = new AbortController();
		ctrl.abort(new Error('user interrupt'));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'], signal: ctrl.signal });
		expect(outcomes[0]?.error).toMatch(/abort|interrupt/i);
		expect(calls).toHaveLength(1);
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] }));
		const again = await runEngines({ query: 'q', engines: ['keenable'] });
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
		const outcomes = await runEngines({ query: 'q', engines: ['keenable', 'tinyfish'] });
		expect(Date.now() - t0).toBeLessThan(3000);
		const keenableOutcome = outcomes.find((o) => o.engine === 'keenable');
		const tinyfishOutcome = outcomes.find((o) => o.engine === 'tinyfish');
		expect(keenableOutcome?.error).toMatch(/engine timeout/);
		expect(tinyfishOutcome?.error).toBeUndefined();
		expect(calls.length).toBeGreaterThanOrEqual(1);
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] }));
		const after = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(after[0]?.hits).toHaveLength(1);
	});
});
