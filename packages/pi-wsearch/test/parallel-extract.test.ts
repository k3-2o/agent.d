import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfigCache } from '../src/config';
import { ABORT_ERROR } from '../src/config';
import { remoteChain, stubReader, type Reader, type RemoteRenderer } from '../src/transport';

const savedFetch = globalThis.fetch;
const savedSetTimeout = globalThis.setTimeout;
const KEY = 'parallel-test-key-00000000';
const PAGE = 'https://example.com/some-page';
const USABLE = (md: string): boolean => md.replace(/\s+/g, '').length >= 100;
const overGate = 'y'.repeat(150);
const underGate = 'a'.repeat(99);
let tmpDir: string | undefined;

interface Call {
	url: string;
	init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal };
}

let calls: Call[] = [];
let order: RemoteRenderer[] = [];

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

function abortAwareHang(): (call: Call) => Promise<Response> {
	return (call: Call) =>
		new Promise<Response>((_resolve, reject) => {
			const sig = call.init.signal;
			if (sig?.aborted) reject(sig.reason ?? new Error('aborted'));
			else sig?.addEventListener('abort', () => reject(sig.reason ?? new Error('aborted')), { once: true });
		});
}

function recorderFail(id: RemoteRenderer): Reader {
	return {
		timeoutMs: 5_000,
		read: async () => {
			order.push(id);
			throw new Error(`${id} failed`);
		},
	};
}

function recorderOk(id: RemoteRenderer): Reader {
	return {
		timeoutMs: 5_000,
		read: async () => {
			order.push(id);
			return { title: id, markdown: overGate };
		},
	};
}

function withChain(chain: string): void {
	process.env.WSEARCH_FETCH_CHAIN = chain;
	resetConfigCache();
}

function withKey(): void {
	process.env.PARALLEL_API_KEY = KEY;
	resetConfigCache();
}

beforeEach(() => {
	order = [];
	tmpDir = mkdtempSync(join(tmpdir(), 'pi-wsearch-ple-'));
	process.env.WSEARCH_CACHE_DIR = tmpDir;
	delete process.env.PARALLEL_API_KEY;
	delete process.env.PARALLEL_KEY;
	delete process.env.TINYFISH_API_KEY;
	delete process.env.TAVILY_API_KEY;
	delete process.env.WSEARCH_FETCH_CHAIN;
	resetConfigCache();
});

afterEach(() => {
	globalThis.fetch = savedFetch;
	globalThis.setTimeout = savedSetTimeout;
	delete process.env.WSEARCH_CACHE_DIR;
	delete process.env.WSEARCH_FETCH_CHAIN;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

describe('parallel extract reader', () => {
	test('parallel reads a page when the chain reaches it', async () => {
		withKey();
		withChain('parallel');
		stubFetch(() =>
			json({
				results: [{ url: PAGE, title: 'T', full_content: overGate, excerpts: ['e'] }],
			}),
		);
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.doc.renderer).toBe('parallel');
			expect(res.doc.markdown).toBe(overGate);
			expect(res.doc.title).toBe('T');
		}
	});

	test('parallel is skipped without a key', async () => {
		withChain('parallel');
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({});
		});
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(false);
		expect(hit).toBe(0);
	});

	test('parallel sits between tinyfish and firecrawl in the default chain', async () => {
		process.env.WSEARCH_CACHE_DIR = tmpDir;
		// availability is config-derived: every stubbed pocket needs a key
		process.env.JINA_API_KEY = 'jina_fake_key';
		process.env.TINYFISH_API_KEY = 'tinyfish_fake_key';
		process.env.PARALLEL_API_KEY = KEY;
		process.env.FIRECRAWL_API_KEY = 'firecrawl_fake_key';
		resetConfigCache();
		const restores = [
			stubReader('jina', recorderFail('jina')),
			stubReader('tinyfish', recorderFail('tinyfish')),
			stubReader('parallel', recorderFail('parallel')),
			stubReader('firecrawl', recorderOk('firecrawl')),
		];
		try {
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['jina', 'tinyfish', 'parallel', 'firecrawl']);
		} finally {
			for (const r of restores) r();
			delete process.env.WSEARCH_CACHE_DIR;
			delete process.env.JINA_API_KEY;
			delete process.env.TINYFISH_API_KEY;
			delete process.env.FIRECRAWL_API_KEY;
			resetConfigCache();
		}
	});

	test('every extract request enables full content', async () => {
		withKey();
		withChain('parallel');
		stubFetch(() => json({ results: [{ url: PAGE, full_content: overGate }] }));
		await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(calls[0]?.url).toBe('https://api.parallel.ai/v1/extract');
		const body = JSON.parse(calls[0].init.body) as {
			urls: string[];
			advanced_settings: { full_content: { max_chars_per_result: number } };
		};
		expect(body.urls).toEqual([PAGE]);
		expect(body.advanced_settings).toEqual({ full_content: { max_chars_per_result: 50000 } });
	});

	test('full content wins over excerpts', async () => {
		withKey();
		withChain('parallel');
		const full = `${'full content text '.repeat(12)}tail`;
		stubFetch(() => json({ results: [{ url: PAGE, full_content: full, excerpts: ['short excerpt'] }] }));
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(true);
		if (res.ok) expect(res.doc.markdown).toBe(full);
	});

	test('excerpts serve when full content is absent', async () => {
		withKey();
		withChain('parallel');
		const first = 'word '.repeat(30);
		const second = 'tail '.repeat(10);
		stubFetch(() => json({ results: [{ url: PAGE, excerpts: [first, second] }] }));
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(true);
		if (res.ok) expect(res.doc.markdown).toBe(`${first}\n${second}`);
	});

	test('an in-band error advances the chain', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('parallel,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() =>
				json({
					results: [{ url: PAGE, full_content: overGate }],
					errors: [{ url: PAGE, error_type: 'fetch_error' }],
				}),
			);
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			if (res.ok) expect(res.doc.renderer).toBe('tinyfish');
			expect(order).toEqual(['tinyfish']);
		} finally {
			restore();
		}
	});

	test('thin content advances the chain', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('parallel,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({ results: [{ url: PAGE, full_content: underGate }] }));
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
		} finally {
			restore();
		}
	});

	test('a timeout advances the chain', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('parallel,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) =>
			savedSetTimeout(fn, Math.min(ms ?? 0, 50), ...rest)) as typeof setTimeout;
		try {
			stubFetch(abortAwareHang());
			const t0 = Date.now();
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(Date.now() - t0).toBeLessThan(3000);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
		} finally {
			restore();
		}
	});

	test('an HTTP failure advances the chain and sheds key material', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('parallel,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({}, 500));
			const advancing = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(advancing.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
			withChain('parallel');
			const exhausted = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(exhausted.ok).toBe(false);
			if (!exhausted.ok) {
				expect(exhausted.error).toContain('parallel');
				expect(exhausted.error).not.toContain(KEY);
			}
		} finally {
			restore();
		}
	});

	test('WSEARCH_FETCH_CHAIN can reorder parallel first', async () => {
		process.env.PARALLEL_API_KEY = KEY;
		process.env.TAVILY_API_KEY = 'tavily-test-key-000000';
		withChain('parallel,tavily');
		const restores = [stubReader('parallel', recorderFail('parallel')), stubReader('tavily', recorderOk('tavily'))];
		try {
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['parallel', 'tavily']);
		} finally {
			for (const r of restores) r();
		}
	});

	test('an abort never spends the chain', async () => {
		withKey();
		withChain('parallel');
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({});
		});
		const ctrl = new AbortController();
		ctrl.abort(new Error('user interrupt'));
		const res = await remoteChain(new URL(PAGE), ctrl.signal, USABLE);
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.aborted).toBe(true);
			expect(res.error).toBe(ABORT_ERROR);
		}
		expect(hit).toBe(0);
	});
});
