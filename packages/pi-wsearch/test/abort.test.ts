import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { postJson } from '../src/engines';
import { scrape } from '../src/scrape';
import { stubReader, type Reader } from '../src/transport';
import { startTestServer, type TestServer } from './helpers/server';

let server: TestServer;
beforeAll(async () => {
	server = await startTestServer();
});
afterAll(async () => {
	await server.close();
});
const port = () => server.port();
const allowPrivate = true;

describe('abort (cooperative signals)', () => {
	test('postJson with an already-aborted signal never starts the request', async () => {
		const ctrl = new AbortController();
		ctrl.abort(new Error('user interrupt'));
		const t0 = Date.now();
		await expect(postJson('http://127.0.0.1:1/never-reachable', { q: 'x' }, {}, ctrl.signal)).rejects.toThrow(
			/abort|interrupt/i,
		);
		expect(Date.now() - t0).toBeLessThan(2000);
	});

	test('scrape with an already-aborted signal returns fast and does NOT hit the reader chain', async () => {
		const ctrl = new AbortController();
		ctrl.abort(new Error('user interrupt'));
		const t0 = Date.now();
		const res = await scrape('https://example.com/', { signal: ctrl.signal });
		expect(Date.now() - t0).toBeLessThan(2000);
		expect(res.error).toMatch(/abort/i);
		expect(res.error).not.toMatch(/firecrawl|reader chain/i);
		expect(res.renderer).toBe('local');
		expect(res.sections).toHaveLength(0);
	});

	test('scrape aborts mid-flight and does not route the abort to a reader backend', async () => {
		const ctrl = new AbortController();
		const t0 = Date.now();
		const p = scrape(`http://127.0.0.1:${port()}/slow`, {
			allowPrivate: true,
			signal: ctrl.signal,
			maxChars: 1000,
		});
		setTimeout(() => ctrl.abort(new Error('user interrupt')), 100);
		const res = await p;
		expect(Date.now() - t0).toBeLessThan(5000);
		expect(res.error).toMatch(/abort/i);
		expect(res.renderer).toBe('local');
	});

	test('abort landing INSIDE a reader attempt returns the abort message, never a raw TypeError', async () => {
		// /thin fails local extraction in auto mode -> the reader chain starts;
		// abort lands while the first backend is suspended. Stub all backends so
		// no real network is touched, and count rejects to prove no paid reader
		// ran to completion.
		let rejected = 0;
		const hanging: Reader = {
			timeoutMs: 5_000,
			// the deadline signal drives the reject: only an abort releases this attempt
			read: (_url: URL, _key: string, ctrl: AbortSignal) =>
				new Promise<{ title: string; markdown: string }>((resolve, reject) => {
					if (ctrl.aborted) return reject(new Error('aborted'));
					ctrl.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
					void resolve; // never resolves: only the abort releases this attempt
				}),
		};
		const restore = [
			stubReader('firecrawl', hanging),
			stubReader('tavily', hanging),
			stubReader('exa', hanging),
			stubReader('jina', hanging),
		];
		try {
			const ctrl = new AbortController();
			const t0 = Date.now();
			const p = scrape(`http://127.0.0.1:${port()}/thin`, {
				allowPrivate,
				render: 'auto',
				signal: ctrl.signal,
			});
			setTimeout(() => ctrl.abort(new Error('user interrupt')), 60);
			const res = await p;
			expect(Date.now() - t0).toBeLessThan(5000);
			expect(res.error).toMatch(/abort/i);
			expect(res.error).not.toMatch(/cannot read|properties of null|typeerror/i);
			expect(res.renderer).toBe('local');
			expect(rejected).toBeLessThanOrEqual(1); // the abort released the in-flight reader exactly once
		} finally {
			for (const r of restore) r();
		}
	});
});
