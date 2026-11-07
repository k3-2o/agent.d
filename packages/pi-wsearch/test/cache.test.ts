import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cacheKey, openCache } from '../src/cache';

describe('cache', () => {
	test('round-trip and TTL expiry', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'wsearch-test-'));
		const c = openCache(join(dir, 'c.json'));
		const k = cacheKey(['a', 'b']);
		expect(c.get(k)).toBeUndefined();
		c.set(k, { v: 1 }, 60_000);
		expect((c.get(k) as any).v).toBe(1);
		await c.flush();
		const c2 = openCache(join(dir, 'c.json')); // reload from disk
		expect((c2.get(k) as any).v).toBe(1);
		const k2 = cacheKey(['expired']);
		c.set(k2, { v: 2 }, -1_000);
		expect(c.get(k2)).toBeUndefined();
		rmSync(dir, { recursive: true, force: true });
	});
	test('expired entries survive reload as stale-if-error reserve, get() never serves them', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'wsearch-purge-'));
		const path = join(dir, 'c.json');
		const stale = cacheKey(['stale']);
		const c = openCache(path);
		c.set(stale, { v: 1 }, -1_000);
		c.set(cacheKey(['fresh']), { v: 2 }, 60_000); // persists BOTH (stale still in store)
		await c.flush();
		const c2 = openCache(path); // load() keeps the expired entry as reserve
		expect(c2.get(stale)).toBeUndefined(); // get() never serves expired copies
		const reserve = c2.peekStale(stale);
		expect(reserve).toBeDefined(); // but peekStale exposes it for stale-if-error
		expect((reserve!.value as { v: number }).v).toBe(1);
		c2.set(cacheKey(['fresh2']), { v: 3 }, 60_000); // persists (reserve rides along)
		await c2.flush();
		const raw = JSON.parse(await Bun.file(path).text()) as { entries: Record<string, unknown> };
		expect(Object.keys(raw.entries)).toContain(stale);
		rmSync(dir, { recursive: true, force: true });
	});
	test('stale-reserve window: entries expired beyond 24h are dropped and the disk file shrinks', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'wsearch-window-'));
		const path = join(dir, 'c.json');
		const recent = cacheKey(['recent-stale']);
		const ancient = cacheKey(['ancient-stale']);
		writeFileSync(
			path,
			JSON.stringify({
				entries: {
					[recent]: { exp: Date.now() - 2 * 3600_000, value: { v: 1 } },
					[ancient]: { exp: Date.now() - 48 * 3600_000, value: { v: 2 } },
				},
				order: [recent, ancient],
			}),
		);
		const c = openCache(path);
		expect(c.peekStale(recent)).toBeDefined();
		expect(c.peekStale(ancient)).toBeUndefined();
		await c.flush();
		const raw = JSON.parse(await Bun.file(path).text()) as { entries: Record<string, unknown> };
		expect(raw.entries[ancient]).toBeUndefined();
		rmSync(dir, { recursive: true, force: true });
	});
	test('corrupt non-numeric exp entries are treated as expired, never served', () => {
		const dir = mkdtempSync(join(tmpdir(), 'wsearch-nan-'));
		const path = join(dir, 'c.json');
		// a tampered/legacy file: exp is not a number — "never expires" would
		// serve it fresh forever and stale-if-error would render ~NaNh old
		writeFileSync(
			path,
			JSON.stringify({ entries: { k: { exp: 'garbage', value: { poisoned: true } } }, order: ['k'] }),
		);
		const c = openCache(path);
		expect(c.get('k')).toBeUndefined(); // never served fresh
		expect(c.peekStale('k')).toBeUndefined(); // never served stale with a NaN age
		rmSync(dir, { recursive: true, force: true });
	});
});
