import { describe, expect, test } from 'bun:test';
import { fuse, type EngineOutcome } from '../src/fuse';
import { applyRerank } from '../src/rerank';
import { interceptFetch, json } from './helpers/fetch-stub';

/* Judgment fixture: hand-built queries with an eyeballed ideal order. The RRF
 * column pins the no-key baseline; the rerank column proves a relevance
 * signal that disagrees with position can overturn it. No live network. */

interface Case {
	name: string;
	outcomes: EngineOutcome[];
	/** expected order with RRF only (derived from positions, not judgment) */
	rrfOrder: string[];
	/** the eyeballed ideal order */
	ideal: string[];
	/** rerank scores per ideal rank (what a good reranker would say) */
	idealScores: number[];
}

const hit = (url: string, title: string, snippet: string) => ({ url, title, snippet });
const oc = (engine: string, hits: ReturnType<typeof hit>[]): EngineOutcome => ({ engine, hits });

const CASES: Case[] = [
	{
		name: 'agreement loses to precision: two mediocre engines vs one precise',
		outcomes: [
			oc('a', [
				hit('https://x.com/seo', 'Best postgres tips 2026', 'top 10 listicle blog spam keywords'),
				hit('https://x.com/docs', 'pgvector documentation', 'halfvec HNSW indexing'),
			]),
			oc('b', [hit('https://y.com/seo', 'Best postgres tips 2026', 'top 10 listicle blog spam keywords')]),
		],
		rrfOrder: ['https://x.com/seo', 'https://x.com/docs'],
		ideal: ['https://x.com/docs', 'https://x.com/seo'],
		idealScores: [0.9, 0.1],
	},
	{
		name: 'thin snippet with exact match beats rich generic',
		outcomes: [
			oc('a', [
				hit('https://r.com/a', 'CVE-2026-1234', 'CVE'),
				hit(
					'https://r.com/b',
					'Weekly security roundup',
					'CVE-2026-1234 patched in release notes with full analysis and workarounds',
				),
			]),
		],
		rrfOrder: ['https://r.com/a', 'https://r.com/b'],
		ideal: ['https://r.com/b', 'https://r.com/a'],
		idealScores: [0.85, 0.4],
	},
	{
		name: 'word-overlap loses to meaning: synonym phrasing',
		outcomes: [
			oc('a', [
				hit('https://s.com/a', 'fix docker daemon not starting', 'troubleshooting guide'),
				hit(
					'https://s.com/b',
					'containerd socket permission denied',
					'the engine fails to boot when the runtime socket is inaccessible',
				),
			]),
		],
		rrfOrder: ['https://s.com/a', 'https://s.com/b'],
		ideal: ['https://s.com/b', 'https://s.com/a'],
		idealScores: [0.92, 0.55],
	},
];

describe('judgment fixture: RRF baseline vs reranked', () => {
	for (const c of CASES) {
		test(`${c.name} — RRF: ${c.rrfOrder.length} candidates`, () => {
			const fused = fuse(c.outcomes);
			expect(fused.map((h) => h.url)).toEqual(c.rrfOrder);
		});

		test(`${c.name} — reranked matches the ideal`, async () => {
			process.env.JINA_API_KEY = 'fixture-key';
			const { restore } = interceptFetch((call) => {
				const docs = (JSON.parse(call.init.body as string) as { documents: string[] }).documents;
				// identical text → identical score; canonical url wins for lookup
				const scoreByDoc = new Map<string, number>();
				for (const h of c.outcomes.flatMap((o) => o.hits)) {
					const text = `${h.title}\n${h.snippet}`;
					if (!scoreByDoc.has(text)) {
						scoreByDoc.set(text, c.idealScores[Math.max(c.ideal.indexOf(h.url), 0)]);
					}
				}
				return json({ results: docs.map((d, i) => ({ index: i, score: scoreByDoc.get(d) })) });
			});
			try {
				const fused = fuse(c.outcomes);
				const out = await applyRerank(fused, 'query');
				expect(out.map((h) => h.url)).toEqual(c.ideal);
			} finally {
				restore();
				delete process.env.JINA_API_KEY;
			}
		});
	}
});
