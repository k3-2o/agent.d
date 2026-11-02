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

interface Store {
	entries: Record<string, Entry>;
	order: string[];
}

export class TtlCache {
	private store: Store = { entries: {}, order: [] };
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
			const raw = JSON.parse(readFileSync(this.file, 'utf8'));
			if (raw && typeof raw === 'object' && typeof raw.entries === 'object') {
				this.store = raw;
				const cutoff = Date.now() - STALE_RESERVE_MS;
				const kept = Object.fromEntries(
					Object.entries(this.store.entries).filter(
						([, e]) => typeof e.exp === 'number' && Number.isFinite(e.exp) && e.exp > cutoff,
					),
				);
				const dropped = Object.keys(kept).length !== Object.keys(this.store.entries).length;
				this.store.entries = kept;
				this.store.order = this.store.order.filter((k) => this.store.entries[k] !== undefined);
				if (dropped) this.persist();
			}
		} catch {
			this.store = { entries: {}, order: [] };
		}
	}

	private persist() {
		try {
			mkdirSync(dirname(this.file), { recursive: true });
			const tmp = this.file + '.tmp';
			this.write = this.write
				.then(() => JSON.stringify(this.store))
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

	/** Entry valid while unexpired; non-numeric/NaN exp (corrupt store) must NOT
	 * count as "never expires" — treat it as expired so a poisoned entry dies. */
	get(key: string): unknown | undefined {
		this.ensureLoaded();
		const e = this.store.entries[key];
		if (!e || typeof e.exp !== 'number' || !Number.isFinite(e.exp) || e.exp < Date.now()) return undefined;
		const i = this.store.order.indexOf(key);
		if (i >= 0) this.store.order.splice(i, 1);
		this.store.order.push(key);
		return e.value;
	}

	/** Expired copy WITHOUT deleting it (stale-if-error reserve). */
	peekStale(key: string): { value: unknown; ageHours: number } | undefined {
		this.ensureLoaded();
		const e = this.store.entries[key];
		if (!e || typeof e.exp !== 'number' || !Number.isFinite(e.exp)) return undefined;
		const ageHours = (Date.now() - e.exp) / 3600_000;
		if (ageHours <= 0) return undefined;
		return { value: e.value, ageHours };
	}
	set(key: string, value: unknown, ttlMs: number) {
		this.ensureLoaded();
		this.store.entries[key] = { exp: Date.now() + ttlMs, value };
		const i = this.store.order.indexOf(key);
		if (i >= 0) this.store.order.splice(i, 1);
		this.store.order.push(key);
		while (this.store.order.length > this.cap) {
			const old = this.store.order.shift()!;
			delete this.store.entries[old];
		}
		this.persist();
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
