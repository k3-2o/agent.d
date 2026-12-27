/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
import type { EngineOutcome, SearchHit } from './engines';
import { isJunk, normalizeUrl, hostOf } from './urls';

export interface FusedHit extends SearchHit {
	engines: string[];
	/** Per-engine rank of this hit: {serper: 1} = serper ranked it #1. */
	engineRanks: { engine: string; rank: number }[];
	rrfScore: number;
	junk: boolean;
}

const RRF_K = 60;

/** Coverage: IDF over the result set itself — no stopword list, any language. */
function tokenize(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter(Boolean),
	);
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
			twin.rrfScore = twin.engineRanks.reduce((s, r) => s + 1 / (RRF_K + r.rank), 0);
			if (h.snippet.length > twin.snippet.length) twin.snippet = h.snippet;
			if (h.title.length > twin.title.length && !twin.title.includes(h.title)) twin.title = h.title;
			continue;
		}
		kept.push(h);
	}
	return { kept };
}

export function queryTermCoverage(hits: { title: string; snippet: string }[], query: string): number {
	if (!hits.length) return 0;
	const queryTerms = [...tokenize(query)].filter((t) => t.length >= 3).slice(0, 6);
	if (!queryTerms.length) return 1;
	const hitTokens = hits.map((h) => tokenize(`${h.title} ${h.snippet}`));
	// absent term = df 0 = full weight: missing a common term is damning
	const idf = (t: string) => {
		const df = hitTokens.filter((tk) => tk.has(t)).length;
		return Math.log(1 + hits.length / (1 + df));
	};
	const total = queryTerms.reduce((s, t) => s + idf(t), 0);
	if (total === 0) return 0;
	const covered = queryTerms.reduce((s, t) => (hitTokens.some((tk) => tk.has(t)) ? s + idf(t) : s), 0);
	return covered / total;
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
			junk: isJunk(hit.url),
		});
	}

	const sorted = collapseNearDuplicates(fused.toSorted((a, b) => b.rrfScore - a.rrfScore)).kept;
	return sorted.toSorted((a, b) => b.rrfScore - a.rrfScore);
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
