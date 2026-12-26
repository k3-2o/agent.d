import { describe, expect, test } from 'bun:test';
import { rerankQuery, applyRerank } from '../src/rerank';
import { interceptFetch, json } from './helpers/fetch-stub';
import type { FusedHit } from '../src/fuse';

describe('jina rerank backend', () => {
	test('maps results to scores by index, posts model+query+documents', async () => {
		let body: Record<string, unknown> = {};
		let auth = '';
		const { restore } = interceptFetch((call) => {
			body = JSON.parse(call.init.body as string) as Record<string, unknown>;
			auth = call.init.headers.authorization ?? '';
			return json({
				results: [
					{ index: 2, score: 0.9 },
					{ index: 0, score: 0.1 },
					{ index: 1, score: 0.5 },
				],
			});
		});
		try {
			const scores = await rerankQuery('q', ['a', 'b', 'c'], 'key-1');
			expect(auth).toBe('Bearer key-1');
			expect(body.model).toBe('jina-reranker-v2-base-multilingual');
			expect(body.query).toBe('q');
			expect(body.documents).toEqual(['a', 'b', 'c']);
			expect(body.top_n).toBe(3);
			expect(scores).toEqual([0.1, 0.5, 0.9]);
		} finally {
			restore();
		}
	});

	test('HTTP 401 throws HttpError (quarantine path)', async () => {
		const { restore } = interceptFetch(() => json({ detail: 'bad key' }, 401));
		try {
			await expect(rerankQuery('q', ['a'], 'k')).rejects.toMatchObject({ name: 'HttpError', status: 401 });
		} finally {
			restore();
		}
	});

	test('malformed body is a fallback, not a throw', async () => {
		const { restore } = interceptFetch(() => json({ unexpected: 'shape' }));
		try {
			const scores = await rerankQuery('q', ['a', 'b'], 'k');
			expect(scores).toBeUndefined();
		} finally {
			restore();
		}
	});

	test('exceeds the 800ms budget → abort error', async () => {
		const { restore } = interceptFetch(
			(call) =>
				// real fetch rejects when its signal fires; the stub must too
				new Promise<Response>((_, reject) => {
					call.init.signal?.addEventListener('abort', () => reject(new Error('abort')), { once: true });
				}),
		);
		try {
			await expect(rerankQuery('q', ['a'], 'k')).rejects.toThrow(/abort|aborterror/i);
		} finally {
			restore();
		}
	});
});

const applyRerankHit = (url: string, title: string, rrf: number): FusedHit => ({
	url,
	title,
	snippet: 'snippet text',
	engines: ['a'],
	engineRanks: [{ engine: 'a', rank: 1 }],
	rrfScore: rrf,
	finalScore: rrf,
	junk: false,
});

describe('applyRerank', () => {
	test('no key → identity (RRF order stands)', async () => {
		delete process.env.JINA_API_KEY;
		const hits = [applyRerankHit('https://a.com/1', 'One', 0.02), applyRerankHit('https://b.com/2', 'Two', 0.01)];
		const out = await applyRerank(hits, 'q');
		expect(out).toBe(hits);
	});

	test('key + ok response → sorted by rerank score, finalScore carries it', async () => {
		process.env.JINA_API_KEY = 'k';
		const { restore } = interceptFetch(() =>
			json({
				results: [
					{ index: 1, score: 0.95 },
					{ index: 0, score: 0.05 },
				],
			}),
		);
		try {
			const hits = [applyRerankHit('https://a.com/1', 'One', 0.02), applyRerankHit('https://b.com/2', 'Two', 0.01)];
			const out = await applyRerank(hits, 'q');
			expect(out[0].url).toBe('https://b.com/2');
			expect(out[0].finalScore).toBe(0.95);
			expect(out[0].rrfScore).toBe(0.01);
		} finally {
			restore();
			delete process.env.JINA_API_KEY;
		}
	});

	test('rerank failure → identity, silently', async () => {
		process.env.JINA_API_KEY = 'k';
		const { restore } = interceptFetch(() => json({ detail: 'quota' }, 429));
		try {
			const hits = [applyRerankHit('https://a.com/1', 'One', 0.02), applyRerankHit('https://b.com/2', 'Two', 0.01)];
			const out = await applyRerank(hits, 'q');
			expect(out).toBe(hits);
			expect(out[0].url).toBe('https://a.com/1');
		} finally {
			restore();
			delete process.env.JINA_API_KEY;
		}
	});

	test('trims to the top 100 by RRF before calling the backend', async () => {
		process.env.JINA_API_KEY = 'k';
		let docCount = 0;
		const { restore } = interceptFetch((call) => {
			docCount = (JSON.parse(call.init.body as string) as { documents: string[] }).documents.length;
			return json({ results: [{ index: 0, score: 1 }] });
		});
		try {
			const hits = Array.from({ length: 130 }, (_, i) =>
				applyRerankHit(`https://h.com/${i}`, `T${i}`, 1 / (60 + i + 1)),
			);
			await applyRerank(hits, 'q');
			expect(docCount).toBe(100);
		} finally {
			restore();
			delete process.env.JINA_API_KEY;
		}
	});
});
