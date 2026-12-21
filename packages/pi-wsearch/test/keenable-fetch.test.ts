import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfigCache } from '../src/config';
import { ABORT_ERROR } from '../src/config';
import { remoteChain, stubReader, type Reader, type RemoteRenderer } from '../src/transport';

const savedFetch = globalThis.fetch;
const savedSetTimeout = globalThis.setTimeout;
const KEY = 'keen_' + 'x'.repeat(30);
const PAGE = 'https://example.com/some-page';
const USABLE = (md: string): boolean => md.replace(/\s+/g, '').length >= 100;
const overGate = 'y'.repeat(150);
const underGate = 'a'.repeat(99);
let tmpDir: string | undefined;

interface Call {
	url: string;
	init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal };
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
	process.env.KEENABLE_API_KEY = KEY;
	resetConfigCache();
}

beforeEach(() => {
	order = [];
	tmpDir = mkdtempSync(join(tmpdir(), 'pi-wsearch-kee-'));
	process.env.WSEARCH_CACHE_DIR = tmpDir;
	delete process.env.KEENABLE_API_KEY;
	delete process.env.KEENABLE_KEY;
	delete process.env.TINYFISH_API_KEY;
	delete process.env.TAVILY_API_KEY;
	delete process.env.WSEARCH_FETCH_CHAIN;
	resetConfigCache();
});

afterEach(() => {
	globalThis.fetch = savedFetch;
	globalThis.setTimeout = savedSetTimeout;
	delete process.env.WSEARCH_CACHE_DIR;
	delete process.env.TINYFISH_API_KEY;
	delete process.env.TAVILY_API_KEY;
	delete process.env.WSEARCH_FETCH_CHAIN;
	if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
	tmpDir = undefined;
	resetConfigCache();
});

describe('keenable fetch reader', () => {
	test('keenable reads a page when the chain reaches it', async () => {
		withKey();
		withChain('keenable');
		stubFetch(() =>
			json({
				content: overGate,
				title: 'T',
			}),
		);
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.doc.renderer).toBe('keenable');
			expect(res.doc.markdown).toBe(overGate);
			expect(res.doc.title).toBe('T');
		}
	});

	test('a response without a title still reads', async () => {
		withKey();
		withChain('keenable');
		stubFetch(() => json({ content: overGate }));
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(true);
		if (res.ok) expect(res.doc.title).toBe('');
	});

	test('keenable is skipped without a key', async () => {
		withChain('keenable');
		let hit = 0;
		stubFetch(() => {
			hit++;
			return json({});
		});
		const res = await remoteChain(new URL(PAGE), undefined, USABLE);
		expect(res.ok).toBe(false);
		expect(hit).toBe(0);
	});

	test('keenable sits between parallel and firecrawl in the default chain', async () => {
		process.env.WSEARCH_CACHE_DIR = tmpDir;
		// availability is config-derived: every stubbed pocket needs a key
		process.env.JINA_API_KEY = 'jina_fake_key';
		process.env.TINYFISH_API_KEY = 'tinyfish_fake_key';
		process.env.PARALLEL_API_KEY = 'parallel_fake_key';
		process.env.KEENABLE_API_KEY = KEY;
		process.env.FIRECRAWL_API_KEY = 'firecrawl_fake_key';
		resetConfigCache();
		const restores = [
			stubReader('jina', recorderFail('jina')),
			stubReader('tinyfish', recorderFail('tinyfish')),
			stubReader('parallel', recorderFail('parallel')),
			stubReader('keenable', recorderFail('keenable')),
			stubReader('firecrawl', recorderOk('firecrawl')),
		];
		try {
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['jina', 'tinyfish', 'parallel', 'keenable', 'firecrawl']);
		} finally {
			for (const r of restores) r();
			delete process.env.WSEARCH_CACHE_DIR;
			delete process.env.JINA_API_KEY;
			delete process.env.TINYFISH_API_KEY;
			delete process.env.PARALLEL_API_KEY;
			delete process.env.FIRECRAWL_API_KEY;
			resetConfigCache();
		}
	});

	test('every fetch request sends the documented shape', async () => {
		withKey();
		withChain('keenable');
		stubFetch(() => json({ content: overGate }));
		await remoteChain(new URL(PAGE), undefined, USABLE);
		const call = calls[0];
		const url = new URL(call.url);
		expect(url.origin + url.pathname).toBe('https://api.keenable.ai/v1/fetch');
		expect(url.searchParams.get('url')).toBe(PAGE);
		expect(url.searchParams.get('max_chars')).toBe('50000');
		expect(url.searchParams.has('live')).toBe(false);
		expect(call.init.method).toBe('GET');
		expect(call.init.body).toBeUndefined();
		expect(call.init.headers['X-API-Key']).toBe(KEY);
	});

	test('thin content advances the chain', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('keenable,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({ content: underGate }));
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
		withChain('keenable,tinyfish');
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

	test('HTTP 404 advances the chain and names keenable when exhausted', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('keenable,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({}, 404));
			const advancing = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(advancing.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
			withChain('keenable');
			const exhausted = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(exhausted.ok).toBe(false);
			if (!exhausted.ok) {
				expect(exhausted.error).toContain('keenable');
				expect(exhausted.error).not.toContain(KEY);
			}
		} finally {
			restore();
		}
	});

	test('HTTP 402 advances the chain and never retries', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('keenable,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({ error: 'out of credits', message: 'out of credits' }, 402));
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
			expect(calls).toHaveLength(1);
		} finally {
			restore();
		}
	});

	test('HTTP 429 advances the chain', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('keenable,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({}, 429));
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
		} finally {
			restore();
		}
	});

	test('HTTP 500 advances the chain and sheds key material', async () => {
		withKey();
		process.env.TINYFISH_API_KEY = 'tinyfish-test-key-000000';
		withChain('keenable,tinyfish');
		const restore = stubReader('tinyfish', recorderOk('tinyfish'));
		try {
			stubFetch(() => json({ error: `boom ${KEY}` }, 500));
			const advancing = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(advancing.ok).toBe(true);
			expect(order).toEqual(['tinyfish']);
			withChain('keenable');
			const exhausted = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(exhausted.ok).toBe(false);
			if (!exhausted.ok) {
				expect(exhausted.error).toContain('keenable');
				expect(exhausted.error).not.toContain(KEY);
			}
		} finally {
			restore();
		}
	});

	test('WSEARCH_FETCH_CHAIN can reorder keenable first', async () => {
		process.env.KEENABLE_API_KEY = KEY;
		process.env.TAVILY_API_KEY = 'tavily-test-key-000000';
		withChain('keenable,tavily');
		const restores = [stubReader('keenable', recorderFail('keenable')), stubReader('tavily', recorderOk('tavily'))];
		try {
			const res = await remoteChain(new URL(PAGE), undefined, USABLE);
			expect(res.ok).toBe(true);
			expect(order).toEqual(['keenable', 'tavily']);
		} finally {
			for (const r of restores) r();
		}
	});

	test('an abort never spends the chain', async () => {
		withKey();
		withChain('keenable');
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
