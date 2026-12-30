import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { validateToolArguments } from '@earendil-works/pi-ai';
import { scrape } from '../src/scrape';
import { resetConfigCache } from '../src/config';
import { stubReader, localFetch, type Reader } from '../src/transport';
import { FETCH_PARAMS } from '../src/tools';
import { startTestServer, type TestServer } from './helpers/server';
import { interceptFetch, json } from './helpers/fetch-stub';

let server: TestServer;
beforeAll(async () => {
	server = await startTestServer();
});
afterAll(async () => {
	await server.close();
});
const port = () => server.port();
const allowPrivate = true;

const READER_IDS = [
	'firecrawl',
	'tavily',
	'exa',
	'jina',
	'kagi',
	'tinyfish',
	'serper',
	'you',
	'parallel',
	'keenable',
] as const;

function stubAllReaders(error: string): { calls: () => number; restore: () => void } {
	let calls = 0;
	const spy: Reader = {
		timeoutMs: 5_000,
		read: async () => {
			calls++;
			throw new Error(error);
		},
	};
	const restore = READER_IDS.map((id) => stubReader(id, spy));
	return { calls: () => calls, restore: () => restore.forEach((r) => r()) };
}

function stubWayback(snapshot: { url: string; timestamp: string } | undefined): {
	lookups: () => number;
	restore: () => void;
} {
	let lookups = 0;
	const { restore } = interceptFetch((call, real) => {
		if (call.url.includes('archive.org/wayback')) {
			lookups++;
			const body = snapshot
				? { archived_snapshots: { closest: { url: snapshot.url, status: '200', timestamp: snapshot.timestamp } } }
				: {};
			return json(body);
		}
		// loopback test server: real passthrough
		return real(call.raw.input, call.raw.init);
	});
	return {
		lookups: () => lookups,
		restore,
	};
}

describe('scrape', () => {
	test('oversized page scrape reports truncated=true with the marker', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/big`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.truncated).toBe(true);
		expect(res.text).toContain('[truncated]');
		expect(res.text.length).toBeLessThanOrEqual(12000);
	});
	test('local fetch + extraction against local server', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/docs`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.title).toBe('Test Docs');
		expect(res.outline).toContain('Reciprocal Rank Fusion');
		expect(res.text).toContain('hybrid search fusion pipelines');
		expect(res.text).not.toContain('nav junk');
	});
	test('SSRF: a redirect hop into private space is rejected, not followed', async () => {
		// hostile page 302 -> own loopback: the HOP must be re-validated, or the
		// internal body (here /docs) would be served as legitimate content
		const res = await scrape(`http://127.0.0.1:${port()}/redirect-internal`, {
			allowPrivate: true,
			render: 'local',
		});
		expect(res.error).toMatch(/private|redirect/i);
		expect(res.text ?? '').not.toContain('Reciprocal Rank Fusion'); // internal body never served
	});
	test('a redirect loop cannot pin the fetch: hop validation bounds it', async () => {
		// the local loop target is loopback, so the per-hop private gate returns
		// first; on public hosts the hop cap (MAX_REDIRECTS) bounds it. Either
		// way the fetch must terminate with an error and NEVER serve content.
		const res = await scrape(`http://127.0.0.1:${port()}/redirect-loop`, {
			allowPrivate: true,
			render: 'local',
		});
		expect(res.error).toMatch(/too many redirects|private/i);
		expect(res.text ?? '').toBe('');
	});
	test('thin page: forced-local succeeds (thin is fine); auto falls to the reader chain → exhausted error', async () => {
		const forced = await scrape(`http://127.0.0.1:${port()}/thin`, {
			allowPrivate,
			render: 'local',
		});
		expect(forced.error).toBeUndefined();
		expect(forced.text.length).toBeGreaterThan(0);
		process.env.WSEARCH_FETCH_CHAIN = 'jina';
		resetConfigCache();
		const chain = stubAllReaders('stubbed reader: unreachable');
		try {
			const auto = await scrape(`http://127.0.0.1:${port()}/thin`, { allowPrivate, render: 'auto' });
			expect(auto.error).toMatch(/reader chain exhausted/);
			expect(chain.calls()).toBeGreaterThan(0);
		} finally {
			chain.restore();
			delete process.env.WSEARCH_FETCH_CHAIN;
			resetConfigCache();
		}
	}, 30000);

	test('auto: a PDF url routes to the reader chain, never the local HTML path', async () => {
		process.env.WSEARCH_FETCH_CHAIN = 'jina';
		resetConfigCache();
		let readerCalled = false;
		let localCalled = false;
		const restoreReader = stubReader('jina', {
			timeoutMs: 5_000,
			read: async () => {
				readerCalled = true;
				return { title: 'PDF Doc', markdown: '# PDF Doc\n\nExtracted pdf body text for the reader path. '.repeat(4) };
			},
		});
		const intercepted = interceptFetch((call) => {
			if (call.url.includes('/report.pdf')) {
				localCalled = true;
				return new Response('%PDF-1.4 fake bytes', { headers: { 'content-type': 'application/pdf' } });
			}
			return new Response('not found', { status: 404 });
		});
		const restoreLocal = intercepted.restore;
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/report.pdf`, { allowPrivate });
			expect(readerCalled).toBe(true);
			expect(localCalled).toBe(true);
			expect(res.renderer).toBe('jina');
			expect(res.text).toContain('Extracted pdf body text');
		} finally {
			restoreReader();
			restoreLocal();
			delete process.env.WSEARCH_FETCH_CHAIN;
			resetConfigCache();
		}
	});

	test('auto: a JS-gated stub page falls to the reader chain without isLowQualityOutput', async () => {
		// verifies the reader fallthrough that isLowQualityOutput used to handle
		process.env.WSEARCH_FETCH_CHAIN = 'jina';
		resetConfigCache();
		const restoreReader = stubReader('jina', {
			timeoutMs: 5_000,
			read: async () => ({
				title: 'Real Doc',
				markdown: '# Real Doc\n\n' + 'Genuine extracted content from the reader after the JS gate. '.repeat(4),
			}),
		});
		const intercepted = interceptFetch((call) => {
			if (call.url.includes('/jsgate')) {
				return new Response('<html><body><p>Please enable JavaScript to view this site.</p></body></html>', {
					headers: { 'content-type': 'text/html' },
				});
			}
			return new Response('not found', { status: 404 });
		});
		const restoreLocal = intercepted.restore;
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/jsgate`, { allowPrivate });
			expect(res.renderer).toBe('jina');
			expect(res.text).toContain('Genuine extracted content');
		} finally {
			restoreReader();
			restoreLocal();
			delete process.env.WSEARCH_FETCH_CHAIN;
			resetConfigCache();
		}
	});

	test('auto: permanent local failure (404) fails fast and never enters the reader chain', async () => {
		const chain = stubAllReaders('reader chain must not be reached');
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/gone`, { allowPrivate, render: 'auto' });
			expect(res.error).toMatch(/404/);
			expect(chain.calls()).toBe(0);
		} finally {
			chain.restore();
		}
	}, 30000);

	test('auto: a bare 404 without content-type still reports the 404', async () => {
		const chain = stubAllReaders('reader chain must not be reached');
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/bare-404`, { allowPrivate, render: 'auto' });
			expect(res.error).toMatch(/404/);
			expect(chain.calls()).toBe(0);
		} finally {
			chain.restore();
		}
	});

	test('local: a bare 429 without content-type is retried once, then reported as 429', async () => {
		const t0 = Date.now();
		try {
			await localFetch(new URL(`http://127.0.0.1:${port()}/bare-429`));
			expect.unreachable();
		} catch (e) {
			expect(String(e)).toMatch(/429/);
			expect(Date.now() - t0).toBeGreaterThanOrEqual(500);
		}
	});

	test('auto: 404 on a public page with a wayback snapshot resurrects it as ARCHIVED', async () => {
		const target = 'http://public.example/gone';
		let lookups = 0;
		const { restore: restoreFetch } = interceptFetch((call, real) => {
			if (call.url.includes('archive.org/wayback')) {
				lookups++;
				const body = {
					archived_snapshots: {
						closest: { url: `http://127.0.0.1:${port()}/archived-docs`, status: '200', timestamp: '20260102101112' },
					},
				};
				return json(body);
			}
			if (call.url.includes('public.example/gone')) {
				return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
			}
			return real(call.raw.input, call.raw.init);
		});
		const chain = stubAllReaders('reader chain must not be reached');
		try {
			const res = await scrape(target, { allowPrivate, render: 'auto' });
			expect(lookups).toBe(1);
			expect(res.error).toBeUndefined();
			expect(res.title).toMatch(/ARCHIVED copy 2026-01-02/);
			expect(res.outline).toContain('Wayback Copy');
			expect(res.text).toContain('archived body text');
		} finally {
			restoreFetch();
			chain.restore();
		}
	});

	test('auto: a private-host 404 skips the archive lookup entirely', async () => {
		const wayback = stubWayback({ url: `http://127.0.0.1:${port()}/archived-docs`, timestamp: '20260102101112' });
		const chain = stubAllReaders('reader chain must not be reached');
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/gone`, { allowPrivate, render: 'auto' });
			expect(wayback.lookups()).toBe(0);
			expect(res.error).toMatch(/404/);
		} finally {
			wayback.restore();
			chain.restore();
		}
	});

	test('auto: 404 with no wayback snapshot fails with the 404, never the reader chain', async () => {
		const wayback = stubWayback(undefined);
		const chain = stubAllReaders('reader chain must not be reached');
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/gone`, { allowPrivate, render: 'auto' });
			expect(res.error).toMatch(/404/);
			expect(chain.calls()).toBe(0);
		} finally {
			wayback.restore();
			chain.restore();
		}
	});

	test("render:'local' on a dead page returns the error instead of throwing", async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/gone`, { allowPrivate, render: 'local' });
		expect(res.error).toMatch(/404/);
		expect(res.text).toBe('');
	});

	test('local: conditional validators hit 304 and report not-modified', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/etagged`, {
			allowPrivate,
			render: 'local',
			validators: { etag: '"v1"' },
		});
		expect(res.error).toBe('not-modified');
	});

	test('local: a fresh fetch reports the etag validator for reuse', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/etagged`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.validators?.etag).toBe('"v1"');
	});

	test('auto: a non-404 local failure (403 wall) falls through to the reader chain', async () => {
		process.env.WSEARCH_FETCH_CHAIN = 'jina';
		resetConfigCache();
		const chain = stubAllReaders('stubbed reader: unreachable');
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/walled`, { allowPrivate, render: 'auto' });
			expect(chain.calls()).toBeGreaterThan(0);
			expect(res.error).toMatch(/reader chain exhausted/);
		} finally {
			chain.restore();
			delete process.env.WSEARCH_FETCH_CHAIN;
			resetConfigCache();
		}
	});

	test('auto: a succeeding reader result is mapped into the scrape shape', async () => {
		const ok: Reader = {
			timeoutMs: 5_000,
			read: async () => ({
				title: 'Walled Doc',
				markdown: '# Walled Doc\n\n' + 'Readable reader markdown for the wall fallthrough path. '.repeat(4),
			}),
		};
		process.env.WSEARCH_FETCH_CHAIN = 'jina';
		resetConfigCache();
		const restore = stubReader('jina', ok);
		try {
			const res = await scrape(`http://127.0.0.1:${port()}/walled`, { allowPrivate, render: 'auto' });
			expect(res.error).toBeUndefined();
			expect(res.renderer).toBe('jina');
			expect(res.title).toBe('Walled Doc');
			expect(res.outline).toContain('Walled Doc');
			expect(res.text).toContain('Readable reader markdown');
		} finally {
			restore();
			delete process.env.WSEARCH_FETCH_CHAIN;
			resetConfigCache();
		}
	});

	test('local: a 403 bot-wall on the first UA retries with the next and succeeds', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/botwall`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.text).toContain('real body text');
	});

	test('FETCH_PARAMS accepts section reads and rejects everything else', () => {
		const tool = { name: 'WebFetch', parameters: FETCH_PARAMS } as never;
		const validate = (args: Record<string, unknown>) => {
			try {
				validateToolArguments(tool, { name: 'WebFetch', arguments: args } as never);
				return true;
			} catch {
				return false;
			}
		};
		expect(validate({ url: 'https://example.com/a', sections: [0] })).toBe(true);
		expect(validate({ url: 'https://example.com/a', sections: [0, 1, 2] })).toBe(true);
		expect(validate({ url: 'https://example.com/a' })).toBe(false); // bare url
		expect(validate({ url: 'https://example.com/a', sections: [] })).toBe(false);
		expect(validate({ url: 'https://example.com/a', sections: [0], offset: 5 })).toBe(false);
		expect(validate({ url: 'https://example.com/a', sections: [0], limit: 25 })).toBe(false);
		expect(validate({ sections: [0] })).toBe(false);
	});
});
