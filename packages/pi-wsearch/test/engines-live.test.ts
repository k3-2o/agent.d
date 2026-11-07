import { describe, expect, test } from 'bun:test';
import { keyStatus } from '../src/config';
import { runEngines } from '../src/engines';

const live = (() => {
	const st = keyStatus();
	return Boolean(st.serper || st.tavily || st.exa);
})();
const maybeLive = live ? test : test.skip;

maybeLive(
	'all configured engines return hits and never leak keys',
	async () => {
		const outcomes = await runEngines({
			query: 'reciprocal rank fusion definition',
			maxResults: 4,
		});
		const alive = outcomes.filter((o) => !o.error);
		expect(alive.length).toBeGreaterThan(0);
		for (const o of outcomes) {
			for (const h of o.hits) {
				expect(h.url).toMatch(/^https?:\/\//);
				expect(JSON.stringify(o)).not.toMatch(/sk-[A-Za-z0-9]{12,}|Bearer\s+\S{12,}/);
			}
		}
	},
	40000,
);

test('runEngines with an empty pin reports the real cause instead of masking it', async () => {
	// an empty engines pin never selects anything, deterministically: the
	// synthetic 'none' outcome must say WHY (no keys / bad pin), not vanish
	const outcomes = await runEngines({ query: 'x', engines: [] });
	expect(outcomes).toHaveLength(1);
	expect(outcomes[0].engine).toBe('none');
	expect(outcomes[0].error).toMatch(/no search engine keys configured|no configured engines/i);
});
