import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const DEFAULT_CAP = 400;
const STALE_RESERVE_MS = 24 * 3600_000;

interface Entry {
	exp: number;
	value: unknown;
}

/** Map iteration order = insertion order, so delete+re-set IS the LRU move;
 * no parallel order array to splice. */
export class TtlCache {
	private entries = new Map<string, Entry>();
	private loaded = false;
	private write = Promise.resolve();
	constructor(
		private file: string,
		private cap = DEFAULT_CAP,
	) {}

	private ensureLoaded() {
		if (this.loaded) return;
		this.loaded = true;
		try {
			if (!existsSync(this.file)) return;
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
			const raw = JSON.parse(readFileSync(this.file, 'utf8')) as {
				entries?: Record<string, Entry>;
				order?: string[];
			} | null;
			if (!raw || typeof raw !== 'object' || typeof raw.entries !== 'object') return;
			const total = Object.keys(raw.entries).length;
			const cutoff = Date.now() - STALE_RESERVE_MS;
			// Legacy files carried an explicit LRU `order` array: seed the Map in
			// that order so eviction under the cap starts at the true oldest.
			const order: string[] = Array.isArray(raw.order)
				? [...raw.order.filter((k): k is string => typeof k === 'string'), ...Object.keys(raw.entries)]
				: Object.keys(raw.entries);
			for (const k of order) {
				const e = raw.entries[k];
				if (typeof e?.exp !== 'number' || !Number.isFinite(e.exp)) continue; // corrupt: dead
				if (e.exp <= cutoff) continue; // beyond the stale reserve: dead
				this.entries.set(k, e);
			}
			// Rewrite only when a stale/corrupt entry was actually dropped; a
			// healthy file must never be rewritten on load.
			if (this.entries.size !== total) this.persist();
		} catch {
			this.entries.clear();
		}
	}

	private persist() {
		try {
			mkdirSync(dirname(this.file), { recursive: true });
			const tmp = `${this.file}.tmp`;
			this.write = this.write
				.then(() => JSON.stringify({ entries: Object.fromEntries(this.entries) }))
				.then((data) => writeFile(tmp, data, 'utf8'))
				.then(() => rename(tmp, this.file))
				.catch(() => {});
		} catch {
			/* cache writes are best-effort */
		}
	}

	flush(): Promise<void> {
		return this.write;
	}

	/** Entry valid while unexpired; corrupt exp (poisoned store) counts as
	 * expired, never "never expires". */
	get(key: string): unknown {
		this.ensureLoaded();
		const e = this.entries.get(key);
		if (!e || e.exp < Date.now()) return undefined;
		this.touch(key, e);
		return e.value;
	}

	/** Expired copy WITHOUT deleting it (stale-if-error reserve). */
	peekStale(key: string): { value: unknown; ageHours: number } | undefined {
		this.ensureLoaded();
		const e = this.entries.get(key);
		if (!e || typeof e.exp !== 'number' || !Number.isFinite(e.exp)) return undefined;
		const ageHours = (Date.now() - e.exp) / 3600_000;
		if (ageHours <= 0) return undefined;
		return { value: e.value, ageHours };
	}

	set(key: string, value: unknown, ttlMs: number) {
		this.ensureLoaded();
		this.touch(key, { exp: Date.now() + ttlMs, value });
		while (this.entries.size > this.cap) {
			const oldest = this.entries.keys().next().value;
			if (oldest === undefined) break;
			this.entries.delete(oldest);
		}
		this.persist();
	}

	private touch(key: string, e: Entry) {
		this.entries.delete(key);
		this.entries.set(key, e);
	}
}

export function cacheKey(parts: string[]): string {
	return createHash('sha256').update(parts.join('|')).digest('hex');
}

/** Search results are NOT cached: exact-repeat reuse is rare; staleness risk is not worth it. */
export const CACHE_TTL_HOURS = 24;

function defaultCacheDir(): string {
	return join(process.env.HOME ?? process.env.USERPROFILE ?? '.', '.pi', 'agent', 'wsearch');
}

export function openCache(file?: string): TtlCache {
	return new TtlCache(file ?? join(defaultCacheDir(), 'cache.json'));
}
