/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
import type { EngineOutcome, SearchHit } from './engines';
import { isJunk, normalizeUrl, hostOf } from './urls';

export interface FusedHit extends SearchHit {
	engines: string[];
	/** Per-engine rank of this hit: {serper: 1} = serper ranked it #1. */
	engineRanks: { engine: string; rank: number }[];
	twinHosts?: number;
	rrfScore: number;
	finalScore: number;
	junk: boolean;
}

const RRF_K = 60;
// Tiny on purpose: RRF already rewards multi-engine agreement, and the bonus
// must never scale with how many engines happen to be configured.
const CONSENSUS_TIEBREAK = 0.003;
const TWIN_HOST_PENALTY = 0.15;
const TWIN_HOST_CAP = 2;

// Dense/semantic ranking dilutes rare technical tokens (CVE-2026-…, pgvector,
// error codes): a verbatim title/snippet hit gets a bounded nudge, never total.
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

function exactMatchBoost(hit: { title: string; snippet: string }, query: string | undefined): number {
	if (!query) return 0;
	const terms = queryTerms(query);
	if (!terms.length) return 0;
	const title = hit.title.toLowerCase();
	const snip = hit.snippet.toLowerCase();
	let matched = 0;
	for (const t of terms) {
		if (termIn(t, title)) matched += 1;
		else if (termIn(t, snip)) matched += 0.5;
	}
	if (!matched) return 0;
	return 0.3 * Math.min(1, matched / terms.length);
}

function bm25Score(hit: { title: string; snippet: string }, terms: string[]): number {
	if (!terms.length) return 0;
	const title = hit.title.toLowerCase();
	const snip = hit.snippet.toLowerCase();
	let score = 0;
	for (const t of terms) {
		const tfTitle = countTerm(t, title);
		const tfSnip = countTerm(t, snip);
		if (!tfTitle && !tfSnip) continue;
		const idf = 1 + Math.min(1, 12 / Math.max(t.length, 1));
		score += idf * (2 * saturate(tfTitle) + saturate(tfSnip));
	}
	return score;
}

const saturate = (tf: number) => (tf * 2.2) / (tf + 1.2);

function countTerm(term: string, text: string): number {
	let n = 0;
	let i = 0;
	for (;;) {
		const m = text.indexOf(term, i);
		if (m < 0) break;
		const before = m === 0 ? ' ' : text[m - 1];
		const after = m + term.length >= text.length ? ' ' : text[m + term.length];
		if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) n++;
		i = m + term.length;
	}
	return n;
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

function collapseNearDuplicates(fused: FusedHit[]): { kept: FusedHit[]; twins: number[] } {
	const kept: FusedHit[] = [];
	const norms = new Map<FusedHit, NormTitle>();
	const twins: number[] = [];
	for (const h of fused) {
		const hn = normFor(h.title);
		norms.set(h, hn);
		const twin = kept.find((k) => isNearDuplicate(norms.get(k)!, hn));
		if (twin) {
			if (hostOf(h.url) !== hostOf(twin.url)) {
				const idx = kept.indexOf(twin);
				twins[idx] = (twins[idx] ?? 0) + 1;
			}
			twin.engines = [...new Set([...twin.engines, ...h.engines])];
			const best = new Map(twin.engineRanks.map((r) => [r.engine, r]));
			for (const r of h.engineRanks) {
				const cur = best.get(r.engine);
				if (!cur || r.rank < cur.rank) best.set(r.engine, r);
			}
			twin.engineRanks = [...best.values()];
			if (h.snippet.length > twin.snippet.length) twin.snippet = h.snippet;
			if (h.title.length > twin.title.length && !twin.title.includes(h.title)) twin.title = h.title;
			continue;
		}
		kept.push(h);
	}
	return { kept, twins };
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

export function fuse(outcomes: EngineOutcome[], query?: string): FusedHit[] {
	const terms = query ? queryTerms(query) : [];
	const rank: Record<string, { hit: SearchHit; ranks: { engine: string; rank: number }[] }> = {};
	let answering = 0;
	for (const oc of outcomes) {
		if (oc.error || !oc.hits.length) continue;
		answering++;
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
		const junk = isJunk(hit.url);
		// agreement breaks only near-ties and is normalized by engines answered,
		// so adding pockets never inflates scores
		const consensus = answering > 0 ? ranks.length / answering : 0;
		let score = rrf + CONSENSUS_TIEBREAK * consensus;
		score *= 1 + exactMatchBoost(hit, query);
		const bm25 = bm25Score(hit, terms);
		if (bm25 > 0) score *= 1 + Math.min(0.25, 0.045 * bm25);
		if (hit.snippet.trim().length < 30) score *= 0.92;
		if (junk) score *= 0.25;
		fused.push({
			...hit,
			engines: ranks.map((r) => r.engine),
			engineRanks: [...ranks].toSorted((a, b) => a.rank - b.rank),
			rrfScore: rrf,
			finalScore: Math.round(score * 1e5) / 1e5,
			junk,
		});
	}
	const sorted = fused.toSorted((a, b) => b.finalScore - a.finalScore);
	const { kept, twins } = collapseNearDuplicates(sorted);
	const penalized = kept.map((h, i) => ({
		...h,
		twinHosts: twins[i] ?? 0,
		finalScore: Math.round(h.finalScore * (1 - TWIN_HOST_PENALTY * Math.min(twins[i] ?? 0, TWIN_HOST_CAP)) * 1e5) / 1e5,
	}));
	return penalized.toSorted((a, b) => b.finalScore - a.finalScore);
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
