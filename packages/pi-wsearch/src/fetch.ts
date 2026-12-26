/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
import { ABORT_ERROR } from './config';
import { cacheKey, CACHE_TTL_HOURS, type TtlCache } from './cache';
import { normalizeUrl } from './urls';
import { scrape, type ScrapeOptions, type ScrapeResult } from './scrape';

const MAX_FETCH_TEXT = 16000;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

type FetchDetails = {
	url: string;
	title: string;
	renderer: string;
	outline: string[];
	sections: { index: number; heading: string; text: string }[];
	section_count: number;
	chars?: number;
	sections_requested?: number[];
	sections_missing?: number[];
	sections_truncated?: number;
	sections_clipped?: number[];
	error?: string;
};

export interface FetchResult {
	content: { type: 'text'; text: string }[];
	details: FetchDetails;
	structuredContent: JsonValue;
	isError?: boolean;
}

export interface FetchPageOptions {
	allowPrivate?: boolean;
	signal?: AbortSignal;
	scrapePage?: (url: string, options: ScrapeOptions) => Promise<ScrapeResult>;
}

export async function fetchPageWithCache(
	cache: Pick<TtlCache, 'get' | 'peekStale' | 'set'>,
	url: string,
	options: FetchPageOptions = {},
): Promise<ScrapeResult> {
	const key = cacheKey(['fetch', 'v3', normalizeUrl(url)]);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
	const cached = cache.get(key) as ScrapeResult | undefined;
	if (cached) return cached;

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
	const stale = cache.peekStale(key) as { value: ScrapeResult; ageHours: number } | undefined;
	const scrapePage = options.scrapePage ?? scrape;
	const result = await scrapePage(url, {
		allowPrivate: options.allowPrivate,
		signal: options.signal,
		validators: stale?.value.validators,
	});
	if (options.signal?.aborted) throw new Error(ABORT_ERROR);

	if (result.error === 'not-modified' && stale?.value) {
		cache.set(key, stale.value, CACHE_TTL_HOURS * 3600_000);
		return stale.value;
	}
	if (!result.error) {
		cache.set(key, result, CACHE_TTL_HOURS * 3600_000);
		return result;
	}
	if (stale?.value && !stale.value.error) {
		return {
			...stale.value,
			title: `${stale.value.title} [STALE — ~${Math.round(stale.ageHours)}h old, live fetch failed]`,
		};
	}
	return result;
}

function fetchErrorResult(details: FetchDetails): FetchResult {
	const error = details.error ?? 'unknown error';
	return {
		content: [{ type: 'text', text: `WebFetch failed: ${error}` }],
		details,
		structuredContent: { ...details },
		isError: true,
	};
}

export function makeFetchResult(res: Awaited<ReturnType<typeof scrape>>, sections: number[]): FetchResult {
	const want = [...new Set(sections.map((i) => Math.max(0, Math.min(res.sections.length - 1, i))))];
	const body = res.outline.length
		? `indices - 0 - ${res.outline.length - 1} section${res.outline.length === 1 ? '' : 's'}\n${res.outline.map((h, i) => `- *${i}* ${h}`).join('\n')}\n\n`
		: '';
	const parts: string[] = [];
	want.forEach((idx) => {
		const s = res.sections[idx];
		if (s === undefined) return;
		const head = res.outline[idx] ? `## [${idx}] ${res.outline[idx]}` : `## [${idx}]`;
		parts.push(`${head}\n\n${s}`);
	});
	let text =
		(res.title ? `# ${res.title}\n\n` : '') + body + parts.join('\n\n') + (res.truncated ? '\n…[truncated]' : '');
	text = text.replace(/\n{3,}/g, '\n\n');
	if (res.title) {
		const t = res.title.trim();
		const lines = text.split('\n');
		const headIdx = lines.findIndex((l) => l.startsWith('# '));
		if (headIdx >= 0) {
			for (let i = headIdx + 1; i < Math.min(lines.length, headIdx + 6); i++) {
				const l = lines[i].replace(/^#+\s*/, '').trim();
				if (l === t) {
					lines.splice(i, 1);
					break;
				}
			}
		}
		text = lines.join('\n').replace(/\n{3,}/g, '\n\n');
	}
	if (res.renderer && res.renderer !== 'local') text += `\n\n[rendered via ${res.renderer}]`;
	const headLen = (res.title ? res.title.length + 2 : 0) + body.length;
	const outlineConsumedBudget = text.length > MAX_FETCH_TEXT && headLen >= MAX_FETCH_TEXT;
	const clipped =
		text.length > MAX_FETCH_TEXT
			? text.slice(0, MAX_FETCH_TEXT) +
				(outlineConsumedBudget
					? '…[clipped: outline consumed budget. codemode fetch for sections; else curl]'
					: '…[clipped by tool]')
			: text;
	const missing = sections.filter((i) => i >= res.sections.length);
	const truncatedCount = want.filter((idx) => res.continued?.includes(idx)).length;

	let budget = MAX_FETCH_TEXT;
	const structuredSections: { index: number; heading: string; text: string }[] = [];
	const clippedSections: number[] = [];
	for (const idx of want) {
		if (budget <= 0) {
			clippedSections.push(idx);
			continue;
		}
		const s = res.sections[idx];
		if (s === undefined) continue;
		const heading = res.outline[idx] ?? '';
		const fullCost = heading.length + s.length;
		if (fullCost <= budget) {
			structuredSections.push({ index: idx, heading, text: s });
			budget -= fullCost;
			continue;
		}
		if (heading.length >= budget) {
			structuredSections.push({ index: idx, heading: heading.slice(0, Math.max(0, budget - 1)) + '…', text: '' });
		} else {
			const textLen = Math.max(0, budget - heading.length - 1);
			structuredSections.push({ index: idx, heading, text: s.slice(0, textLen) + (textLen < s.length ? '…' : '') });
		}
		clippedSections.push(idx);
		budget = 0;
	}
	const details = {
		url: res.url,
		title: res.title,
		renderer: res.renderer,
		outline: res.outline,
		sections: structuredSections,
		section_count: structuredSections.length,
		chars: clipped.length,
		sections_requested: [...new Set(sections)],
		sections_missing: [...new Set(missing)],
		sections_truncated: truncatedCount,
		sections_clipped: clippedSections,
		...(res.publishedAt ? { publishedAt: res.publishedAt } : {}),
		...(res.paywalled ? { paywalled: true } : {}),
		...(res.error ? { error: res.error } : {}),
	};
	if (res.error) return fetchErrorResult(details);
	return { content: [{ type: 'text', text: clipped }], details, structuredContent: { ...details } };
}
