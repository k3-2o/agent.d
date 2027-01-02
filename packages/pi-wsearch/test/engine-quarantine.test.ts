/* oxlint-disable eslint/no-await-in-loop -- quarantine is process-lifetime state: sequential rounds are the point */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetConfigCache } from '../src/config';
import { clearDeadEngines, runEngines } from '../src/engines';
import { interceptFetch, json } from './helpers/fetch-stub';

const fetchReturning = (status: number): { requests: () => number; restore: () => void } => {
	const { calls, restore } = interceptFetch(() => json({ error: 'upstream' }, status));
	return { requests: () => calls.length, restore };
};

describe('engine quarantine', () => {
	beforeEach(() => {
		process.env.SERPER_API_KEY = 'test-key-123456';
		process.env.WSEARCH_ENGINES = 'serper';
		resetConfigCache();
		clearDeadEngines();
	});

	afterEach(() => {
		delete process.env.SERPER_API_KEY;
		delete process.env.WSEARCH_ENGINES;
		resetConfigCache();
		clearDeadEngines();
	});

	test('HTTP 401 quarantines the engine: no second request this process', async () => {
		const upstream = fetchReturning(401);
		try {
			const first = await runEngines({ query: 'rrf' });
			expect(first[0].error).toMatch(/401/);
			expect(upstream.requests()).toBe(1);

			const second = await runEngines({ query: 'rrf' });
			expect(upstream.requests()).toBe(1);
			expect(second[0].error).toMatch(/temporarily unavailable/);
		} finally {
			upstream.restore();
		}
	});

	test('HTTP 402 and 403 quarantine too', async () => {
		for (const status of [402, 403]) {
			clearDeadEngines();
			const upstream = fetchReturning(status);
			try {
				await runEngines({ query: 'rrf' });
				await runEngines({ query: 'rrf' });
				expect(upstream.requests()).toBe(1);
			} finally {
				upstream.restore();
			}
		}
	});

	test('HTTP 429 and 500 never quarantine: the engine is retried next round', async () => {
		for (const status of [429, 500]) {
			clearDeadEngines();
			const upstream = fetchReturning(status);
			try {
				await runEngines({ query: 'rrf' });
				expect(upstream.requests()).toBe(1);
				await runEngines({ query: 'rrf' });
				expect(upstream.requests()).toBe(2);
			} finally {
				upstream.restore();
			}
		}
	});
});

test('runEngines with an empty pin reports the real cause instead of masking it', async () => {
	const outcomes = await runEngines({ query: 'x', engines: [] });
	expect(outcomes).toHaveLength(1);
	expect(outcomes[0].engine).toBe('none');
	expect(outcomes[0].error).toMatch(/no search engine keys configured|no configured engines/i);
});
