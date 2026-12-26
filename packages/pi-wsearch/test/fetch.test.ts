import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cacheKey, openCache, type TtlCache } from '../src/cache';
import { fetchPageWithCache, makeFetchResult } from '../src/fetch';
import type { ScrapeOptions, ScrapeResult } from '../src/scrape';
import { normalizeUrl } from '../src/urls';

let dir: string;
let cache: TtlCache;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'wsearch-fetch-'));
	cache = openCache(join(dir, 'cache.json'));
});

afterEach(async () => {
	await cache.flush();
	rmSync(dir, { recursive: true, force: true });
});

const URL = 'https://example.com/page';
const keyFor = (url: string) => cacheKey(['fetch', 'v3', normalizeUrl(url)]);

function page(overrides: Partial<ScrapeResult> = {}): ScrapeResult {
	return {
		url: URL,
		title: 'Page title',
		renderer: 'local',
		outline: ['Section'],
		sections: ['Page body'],
		text: 'Page body',
		truncated: false,
		continued: [],
		...overrides,
	};
}

describe('fetch text clipping', () => {
	test('outline larger than the budget reports the codemode escape, section body absent', () => {
		const outline = Array.from({ length: 200 }, (_, i) => `Heading ${i} ${'x'.repeat(80)}`);
		const res = page({ outline, sections: ['tiny body'] });

		const result = makeFetchResult(res, [0]);

		expect(
			result.content[0].text.endsWith('…[clipped: outline consumed budget. codemode fetch for sections; else curl]'),
		).toBe(true);
		expect(result.content[0].text).not.toContain('tiny body');
	});
	test('long content with a small outline keeps the plain clip marker', () => {
		const res = page({ sections: ['b'.repeat(20000)] });

		const result = makeFetchResult(res, [0]);

		expect(result.content[0].text.endsWith('…[clipped by tool]')).toBe(true);
		expect(result.content[0].text).not.toContain('outline consumed budget');
	});

	test('text within the budget carries no clip marker', () => {
		const result = makeFetchResult(page(), [0]);

		expect(result.content[0].text).not.toContain('clipped');
	});
});

describe('fetch page cache policy', () => {
	test('mid-flight abort never refreshes or serves stale data', async () => {
		const stale = page();
		cache.set(keyFor(URL), stale, -1_000);
		const controller = new AbortController();

		const result = fetchPageWithCache(cache, URL, {
			signal: controller.signal,
			scrapePage: async () => {
				controller.abort();
				return page({ error: 'not-modified' });
			},
		});

		await expect(result).rejects.toThrow(/abort/i);
		expect(cache.get(keyFor(URL))).toBeUndefined();
	});

	test('live failure serves a stale copy with its age marked', async () => {
		const stale = page();
		cache.set(keyFor(URL), stale, -2 * 3600_000);

		const result = await fetchPageWithCache(cache, URL, {
			scrapePage: async () => page({ error: 'HTTP 500' }),
		});

		expect(result.title).toBe('Page title [STALE — ~2h old, live fetch failed]');
		expect(result.sections).toEqual(stale.sections);
	});

	test('without usable stale data, returns the live scrape error', async () => {
		const failed = page({ error: 'HTTP 500' });

		const result = await fetchPageWithCache(cache, URL, { scrapePage: async () => failed });

		expect(result).toEqual(failed);
	});

	test('not-modified refreshes and serves stale data using its validators', async () => {
		const stale = page({ validators: { etag: 'etag-v1', lastModified: 'yesterday' } });
		cache.set(keyFor(URL), stale, -1_000);
		let validators: ScrapeOptions['validators'];

		const result = await fetchPageWithCache(cache, URL, {
			scrapePage: async (_url, options) => {
				validators = options.validators;
				return page({ error: 'not-modified' });
			},
		});

		expect(validators).toEqual(stale.validators);
		expect(result).toEqual(stale);
		expect(cache.get(keyFor(URL))).toEqual(stale);
	});

	test('successful scrape is cached', async () => {
		const fresh = page({ title: 'Fresh page' });

		const result = await fetchPageWithCache(cache, URL, { scrapePage: async () => fresh });

		expect(result).toEqual(fresh);
		expect(cache.get(keyFor(URL))).toEqual(fresh);
	});

	test('fresh cache hit skips scraping', async () => {
		const cached = page();
		cache.set(keyFor(URL), cached, 60_000);
		let scrapes = 0;

		const result = await fetchPageWithCache(cache, URL, {
			scrapePage: async () => {
				scrapes++;
				return page({ title: 'Fresh page' });
			},
		});

		expect(result).toEqual(cached);
		expect(scrapes).toBe(0);
	});
});
