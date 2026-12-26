import { getConfig } from './config';
import { HttpError } from './errors';
import type { FusedHit } from './fuse';

/** Jina rerank: the one relevance scorer. Returns per-document scores in
 * input order, or undefined when the response is unusable (caller falls
 * back to RRF ordering). */

const RERANK_URL = 'https://api.jina.ai/v1/rerank';
const RERANK_MODEL = 'jina-reranker-v2-base-multilingual';
const RERANK_TIMEOUT = 800;

interface RerankResponse {
	results?: { index: number; score: number }[];
}

export async function rerankQuery(
	query: string,
	documents: string[],
	key: string,
	signal?: AbortSignal,
): Promise<number[] | undefined> {
	const ctrl = new AbortController();
	const abort = () => ctrl.abort(signal?.reason ?? new Error('rerank aborted'));
	if (signal?.aborted) abort();
	else signal?.addEventListener('abort', abort, { once: true });
	const timer = setTimeout(abort, RERANK_TIMEOUT, signal?.reason ?? new Error('rerank timeout'));
	try {
		const res = await fetch(RERANK_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
			body: JSON.stringify({ model: RERANK_MODEL, query, documents, top_n: documents.length }),
			signal: ctrl.signal,
		});
		if (!res.ok) throw new HttpError(res.status);
		const data = (await res.json().catch(() => undefined)) as RerankResponse | undefined;
		const results = data?.results;
		if (!Array.isArray(results) || results.some((r) => !Number.isFinite(r?.score) || !Number.isInteger(r?.index))) {
			return undefined;
		}
		const scores = Array.from({ length: documents.length }, () => Number.NEGATIVE_INFINITY);
		for (const r of results) scores[r.index] = r.score;
		return scores;
	} finally {
		clearTimeout(timer);
	}
}

const RERANK_TRIM = 100;

/** Sort hits by the reranker's judgment; any failure silently keeps the RRF
 * order. finalScore becomes the rerank score (rrfScore is preserved). */
export async function applyRerank(hits: FusedHit[], query: string, signal?: AbortSignal): Promise<FusedHit[]> {
	const key = getConfig().jinaKey;
	if (!key || hits.length < 2) return hits;
	const pool = hits.toSorted((a, b) => b.finalScore - a.finalScore).slice(0, RERANK_TRIM);
	let scores: number[] | undefined;
	try {
		scores = await rerankQuery(
			query,
			pool.map((h) => `${h.title}\n${h.snippet}`),
			key,
			signal,
		);
	} catch {
		return hits;
	}
	if (!scores) return hits;
	return pool.map((h, i) => ({ ...h, finalScore: scores[i] })).toSorted((a, b) => b.finalScore - a.finalScore);
}
