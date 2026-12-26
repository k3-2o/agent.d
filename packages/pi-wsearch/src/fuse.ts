/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
import type { EngineOutcome, SearchHit } from './engines';
import { isJunk, normalizeUrl, hostOf } from './urls';

export type { EngineOutcome } from './engines';

export interface FusedHit extends SearchHit {
	engines: string[];
	/** Per-engine rank of this hit: {serper: 1} = serper ranked it #1. */
	engineRanks: { engine: string; rank: number }[];
	rrfScore: number;
	finalScore: number;
	junk: boolean;
}

const RRF_K = 60;
const STOPWORDS = new Set([
	'a',
	'an',
	'the',
	'and',
	'or',
	'but',
	'nor',
	'for',
	'so',
	'yet',
	'of',
	'to',
	'in',
	'on',
	'at',
	'by',
	'with',
	'from',
	'as',
	'is',
	'are',
	'was',
	'were',
	'be',
	'been',
	'being',
	'it',
	'its',
	'this',
	'that',
	'these',
	'those',
	'how',
	'what',
	'why',
	'when',
	'where',
	'which',
	'who',
	'whom',
	'do',
	'does',
	'did',
	'can',
	'could',
	'should',
	'would',
	'may',
	'might',
	'must',
	'not',
	'no',
	'yes',
	'about',
	'into',
	'over',
	'up',
	'down',
	'out',
	'off',
	'than',
	'then',
	'now',
	'too',
	'very',
	'get',
	'use',
	'using',
	'vs',
	'versus',
	'best',
	'top',
	'list',
	'your',
	'our',
	'their',
	'they',
	'he',
	'she',
	'we',
	'you',
	'i',
	'have',
	'has',
	'had',
	'there',
	'here',
	'all',
	'any',
	'each',
	'some',
	'more',
	'most',
	'only',
	'also',
	'just',
	's',
	't',
]);

function queryTerms(query: string): string[] {
	const terms: string[] = [];
	for (const w of query.toLowerCase().split(/[^a-z0-9]+/)) {
		if (w.length < 3 || STOPWORDS.has(w)) continue;
		terms.push(w);
	}
	return [...new Set(terms)].slice(0, 6);
}

function termIn(term: string, text: string): boolean {
	let i = text.indexOf(term);
	for (; i >= 0; i = text.indexOf(term, i + 1)) {
		const before = i === 0 ? ' ' : text[i - 1];
		const after = i + term.length >= text.length ? ' ' : text[i + term.length];
		if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
	}
	return false;
}

function normTitle(s: string): string {
	return s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\b(a|an|the|and|or|for|of|to|in|on|at|with|by|from|is|are|was|were|this|that|these|those)\b/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

interface NormTitle {
	title: string;
	words: string[];
}

function normFor(s: string): NormTitle {
	const title = normTitle(s);
	return { title, words: [...new Set(title.split(' ').filter(Boolean))] };
}

function isNearDuplicate(a: NormTitle, b: NormTitle): boolean {
	const { title: A, words: ta } = a;
	const { title: B, words: tb } = b;
	if (ta.length < 3 || tb.length < 3) return false;
	if (A === B) return true;
	const inter = ta.filter((w) => tb.includes(w)).length;
	const jacc = inter / Math.max(new Set([...ta, ...tb]).size, 1);
	if (jacc >= 0.85) return true;
	return (A.startsWith(B) || B.startsWith(A)) && Math.abs(ta.length - tb.length) <= 1;
}

function collapseNearDuplicates(fused: FusedHit[]): { kept: FusedHit[] } {
	const kept: FusedHit[] = [];
	const norms = new Map<FusedHit, NormTitle>();
	for (const h of fused) {
		const hn = normFor(h.title);
		norms.set(h, hn);
		const twin = kept.find((k) => isNearDuplicate(norms.get(k)!, hn));
		if (twin) {
			twin.engines = [...new Set([...twin.engines, ...h.engines])];
			const best = new Map(twin.engineRanks.map((r) => [r.engine, r]));
			for (const r of h.engineRanks) {
				const cur = best.get(r.engine);
				if (!cur || r.rank < cur.rank) best.set(r.engine, r);
			}
			twin.engineRanks = [...best.values()];
			// pooled ranks change the RRF sum: recompute, don't stay stale
			twin.rrfScore = twin.engineRanks.reduce((s, r) => s + 1 / (RRF_K + r.rank), 0);
			twin.finalScore = twin.rrfScore;
			if (h.snippet.length > twin.snippet.length) twin.snippet = h.snippet;
			if (h.title.length > twin.title.length && !twin.title.includes(h.title)) twin.title = h.title;
			continue;
		}
		kept.push(h);
	}
	return { kept };
}

export function queryTermCoverage(hits: { title: string; snippet: string }[], query: string): number {
	const terms = queryTerms(query);
	if (!terms.length) return 1;
	let matched = 0;
	for (const t of terms) {
		const found = hits.some((h) => termIn(t, h.title.toLowerCase()) || termIn(t, h.snippet.toLowerCase()));
		if (found) matched += 1;
	}
	return matched / terms.length;
}

const COVERAGE_LOW_THRESHOLD = 0.5;

export function coverageLow(hits: { title: string; snippet: string }[], query: string): boolean[] {
	if (!query.trim()) return [];
	const setCoverage = queryTermCoverage(hits, query);
	if (setCoverage < COVERAGE_LOW_THRESHOLD) return hits.map(() => false);
	return hits.map((h) => queryTermCoverage([h], query) < COVERAGE_LOW_THRESHOLD);
}

export function fuse(outcomes: EngineOutcome[]): FusedHit[] {
	const rank: Record<string, { hit: SearchHit; ranks: { engine: string; rank: number }[] }> = {};
	for (const oc of outcomes) {
		if (oc.error || !oc.hits.length) continue;
		oc.hits.forEach((h, i) => {
			const key = normalizeUrl(h.url);
			const slot = (rank[key] ??= { hit: { ...h }, ranks: [] });
			slot.ranks.push({ engine: oc.engine, rank: i + 1 });
			if (h.snippet.length > slot.hit.snippet.length) slot.hit.snippet = h.snippet;
			if (!slot.hit.title && h.title) slot.hit.title = h.title;
			slot.hit.date ??= h.date;
		});
	}
	const fused: FusedHit[] = [];
	for (const [, { hit, ranks }] of Object.entries(rank)) {
		let rrf = 0;
		for (const r of ranks) rrf += 1 / (RRF_K + r.rank);
		fused.push({
			...hit,
			engines: ranks.map((r) => r.engine),
			engineRanks: [...ranks].toSorted((a, b) => a.rank - b.rank),
			rrfScore: rrf,
			finalScore: rrf,
			junk: isJunk(hit.url),
		});
	}

	const sorted = collapseNearDuplicates(fused.toSorted((a, b) => b.finalScore - a.finalScore)).kept;
	return sorted.toSorted((a, b) => b.finalScore - a.finalScore);
}

export function diversifyByHost(hits: FusedHit[], maxPerHost = 2): FusedHit[] {
	const perHost = new Map<string, number>();
	const out: FusedHit[] = [];
	for (const h of hits) {
		const host = hostOf(h.url);
		const n = perHost.get(host) ?? 0;
		if (n >= maxPerHost) continue;
		perHost.set(host, n + 1);
		out.push(h);
	}
	return out;
}

export function selectSearchResults(
	hits: FusedHit[],
	query: string,
	maxResults: number,
): { hits: FusedHit[]; coverageLow: boolean[] } {
	const visible = diversifyByHost(hits.filter((hit) => !hit.junk)).slice(0, maxResults);
	return { hits: visible, coverageLow: coverageLow(visible, query) };
}
