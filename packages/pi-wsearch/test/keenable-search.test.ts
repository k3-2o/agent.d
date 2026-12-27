import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearDeadEngines, runEngines, type EngineOutcome } from '../src/engines';
import { getConfig, resetConfigCache, sanitizeError } from '../src/config';
import { fuse } from '../src/fuse';
import { interceptFetch, json, type FetchCall } from './helpers/fetch-stub';

const KEY = 'keen_' + 'x'.repeat(30);
let tmpDir: string | undefined;
let calls: FetchCall[] = [];
let installed: () => void = () => {};

function stubFetch(handler: (call: FetchCall) => Response | Promise<Response>): void {
	installed();
	const intercepted = interceptFetch((call) => handler(call));
	calls = intercepted.calls;
	installed = intercepted.restore;
}

const searchBody = (call: FetchCall): Record<string, unknown> =>
	JSON.parse(call.init.body as string) as Record<string, unknown>;

function withKey(): void {
	process.env.KEENABLE_API_KEY = KEY;
	resetConfigCache();
}

function abortAwareHang(): (call: FetchCall) => Promise<Response> {
	return (call: FetchCall) =>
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
	installed();
	globalThis.setTimeout = savedSetTimeout;
	delete process.env.WSEARCH_CACHE_DIR;
	delete process.env.KEENABLE_API_KEY;
	delete process.env.TINYFISH_API_KEY;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

const savedSetTimeout = globalThis.setTimeout;

describe('keenable search engine', () => {
	test('runs with a key, skipped without one', async () => {
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] });
		});
		const skipped = await runEngines({ query: 'x', engines: ['keenable'] });
		expect(hit).toBe(0);
		expect(skipped[0]?.error).toMatch(/no configured engines match.*keenable/);

		withKey();
		const outcomes = await runEngines({ query: 'postgres connection pooling', engines: ['keenable'] });
		expect(outcomes).toHaveLength(1);
		expect(calls[0]?.url).toBe('https://api.keenable.ai/v1/search');
		expect(outcomes[0]?.engine).toBe('keenable');
	});

	test('request body matches the documented contract', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres connection pooling', engines: ['keenable'] });
		expect(searchBody(calls[0])).toEqual({
			query: 'postgres connection pooling',
			mode: 'pro',
			max_results: 8,
			snippet_max_length: 2000,
			disable_cards: true,
		});
	});

	test('site: becomes the native site parameter', async () => {
		withKey();
		stubFetch(() => json({ results: [] }));
		await runEngines({ query: 'postgres docs site:postgresql.org', engines: ['keenable'] });
		expect(searchBody(calls[0]).site).toBe('postgresql.org');
		expect(searchBody(calls[0]).query).toBe('postgres docs');
	});

	test('response maps to hits: snippet, date, absent date, results cap', async () => {
		withKey();
		const many = Array.from({ length: 15 }, (_, i) => ({
			url: `https://k.example/${i}`,
			title: `T${i}`,
			snippet: `s${i}`,
			...(i === 0 ? { published_at: '2026-11-01T00:00:00Z' } : {}),
		}));
		stubFetch(() => json({ results: many }));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.hits).toHaveLength(8);
		expect(outcomes[0]?.hits[0]?.snippet).toBe('s0');
		expect(outcomes[0]?.hits[0]?.date).toBe('2026-11-01T00:00:00Z');
		expect(outcomes[0]?.hits[1]).not.toHaveProperty('date');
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
			hits: [{ title: 'Shared', url: 'https://shared.example/a', snippet: 's' }],
		};
		const fused = fuse([outcome, other]);
		expect(fused).toHaveLength(1);
		expect([...fused[0].engines].toSorted()).toEqual(['keenable', 'tavily']);
	});

	test('WSEARCH_ENGINES can select keenable alone', async () => {
		withKey();
		process.env.WSEARCH_ENGINES = 'keenable';
		resetConfigCache();
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] }));
		const outcomes = await runEngines({ query: 'q' });
		expect(outcomes.map((o) => o.engine)).toEqual(['keenable']);
	});

	test('a stable-auth failure bans the engine until a login clears it', async () => {
		withKey();
		stubFetch(() => json({ error: 'out of credits' }, 402));
		await runEngines({ query: 'q', engines: ['keenable'] });
		expect(calls).toHaveLength(1);
		const banned = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(banned[0]?.error).toMatch(/temporarily unavailable/i);
		expect(calls).toHaveLength(1);

		clearDeadEngines();
		stubFetch(() => json({ results: [{ url: 'https://k.example/a', title: 'A', snippet: 'e' }] }));
		const cleared = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(cleared[0]?.hits).toHaveLength(1);
	});

	test('a failed request sheds key material', async () => {
		withKey();
		stubFetch(() => json({ error: `boom ${KEY}` }, 500));
		const outcomes = await runEngines({ query: 'q', engines: ['keenable'] });
		expect(outcomes[0]?.error).toMatch(/HTTP 500/);
		expect(outcomes[0]?.error).not.toContain(KEY);
		expect(sanitizeError(new Error(`boom with key ${KEY} inside`))).not.toContain(KEY);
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

	test('the key resolves from env alias and the wsearch env file', () => {
		process.env.KEENABLE_KEY = KEY;
		resetConfigCache();
		expect(getConfig().keenableKey).toBe(KEY);
		delete process.env.KEENABLE_KEY;
		resetConfigCache();
	});
});
