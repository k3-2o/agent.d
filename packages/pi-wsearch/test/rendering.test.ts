/**
 * Tool result renderers preserve full expanded formatting in both Pi expansion states.
 */
import { describe, expect, test, beforeAll } from 'bun:test';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { registerWebTools } from '../src/tools';
import { buildSearchText } from '../src/view';

beforeAll(() => initTheme());

// Real SGR so the markers survive pi-tui Text's ANSI-aware re-wrapping.
const DIM = '\u001b[2m';
const ACCENT = '\u001b[31m';
const reset = '\u001b[0m';
const esc = (n: number, s: string) => `\u001b[${n}m${s}${reset}`;
/** Fake theme: distinct real SGR per style key. */
const SIZE: Record<string, number> = {
	dim: 2,
	accent: 31,
	muted: 90,
	warning: 33,
	toolOutput: 96,
	success: 32,
	error: 91,
};
/** Fake theme: distinct real SGR per style key. */
const theme = {
	colors: { mdHeading: 'test' },
	fg: (code: string, s: string) => (code in SIZE ? esc(SIZE[code], s) : s),
	bold: (s: string) => esc(1, s),
	italic: (s: string) => esc(3, s),
} as never;

type CompiledTool = {
	name: string;
	renderCall: (args: unknown, th: never) => { render(width: number): string[] };
	renderResult: (
		result: { content: { type: string; text?: string }[] },
		options: { expanded: boolean },
		th: never,
	) => {
		render(width: number): string[];
	};
};

function tools(): Record<string, CompiledTool> {
	const regs: CompiledTool[] = [];
	const stub = { registerTool: (t: CompiledTool) => void regs.push(t) } as never;
	registerWebTools(stub);
	return Object.fromEntries(regs.map((t) => [t.name, t]));
}

const render = (t: CompiledTool, text: string, expanded: boolean, width = 60): string[] =>
	t.renderResult({ content: [{ type: 'text', text }] }, { expanded }, theme).render(width);

/** Strip SGR (and any fake markers) back to plain text. */
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g');
const strip = (s: string): string => s.replace(ANSI, '');

/** content = every line except the expand hint (… N more lines). */
function contentLines(lines: string[]): string[] {
	return lines.filter((l) => !l.includes('more lines'));
}
function isHint(l: string): boolean {
	return l.includes('more lines');
}
function anyContain(lines: string[], token: string): boolean {
	return lines.some((l) => l.includes(token));
}

describe('WebSearch call rendering', () => {
	const { WebSearch } = tools();

	test('moves an overflowing query wholly below the tool name', () => {
		const lines = WebSearch.renderCall({ query: 'one two three four five' }, theme).render(24).map(strip);
		expect(lines[0]).toBe('WebSearch');
		expect(lines[1]).toBe('one two three four five');
	});

	test('keeps a short query inline', () => {
		const lines = WebSearch.renderCall({ query: 'cats' }, theme).render(24).map(strip);
		expect(lines).toEqual(['WebSearch cats']);
	});

	test('counts max_results when deciding whether the call fits', () => {
		const call = WebSearch.renderCall({ query: 'cats', max_results: 8 }, theme);
		expect(call.render(20).map(strip)).toEqual(['WebSearch cats max=8']);
		expect(call.render(19).map(strip)[0]).toBe('WebSearch');
	});
});

describe('WebSearch result rendering', () => {
	const { WebSearch } = tools();

	test('collapsed output is empty and expansion shows full formatted output', () => {
		const raw = buildSearchText(
			{
				hits: Array.from({ length: 6 }, (_, i) => ({
					title: `Result ${i + 1} — a fairly long title that wraps at this width`,
					url: `https://example.com/${i + 1}/long/path`,
					snippet: 'a snippet long enough to wrap across many lines of tool output text body',
					engines: ['serper', 'exa'],
					engineRanks: [
						{ engine: 'serper', rank: i + 1 },
						{ engine: 'exa', rank: 3 },
					],
					rrfScore: 1,
					junk: false,
				})),
				enginesUsed: ['serper', 'exa'],
				errored: [],
				fatal: undefined,
			},
			60,
		);
		const collapsed = render(WebSearch, raw, false);
		const expanded = render(WebSearch, raw, true);
		expect(collapsed.map(strip).join('').trim()).toBe('');
		expect(expanded.some(isHint)).toBe(false);
		expect(expanded.length).toBeGreaterThan(7);
	});

	test('expanded output keeps chapter formatting and has no separate index', () => {
		const raw = buildSearchText(
			{
				hits: [
					{
						title: 'ChapterOne long title',
						url: 'https://example.com/1',
						snippet: 'snippet body',
						engines: ['serper', 'exa'],
						engineRanks: [
							{ engine: 'serper', rank: 1 },
							{ engine: 'exa', rank: 2 },
						],
						rrfScore: 1,
						junk: false,
					},
					{
						title: 'ChapterTwo',
						url: 'https://example.com/2',
						snippet: 'more body',
						engines: ['serper'],
						engineRanks: [{ engine: 'serper', rank: 2 }],
						rrfScore: 1,
						junk: false,
					},
				],
				enginesUsed: ['serper', 'exa'],
				errored: [],
				fatal: undefined,
			},
			60,
		);
		const lines = render(WebSearch, raw, true);
		const content = contentLines(lines);
		// a ## chapter header renders bold (search variant)
		expect(content.some((l) => strip(l).startsWith('## ') && l.includes('\u001b[1m'))).toBe(true);
		expect(content.some((l) => /^\s*\d+\. /.test(strip(l)))).toBe(false);
		expect(content.some((l) => !l.includes(DIM))).toBe(true);
	});
});

describe('WebFetch call rendering', () => {
	const { WebFetch } = tools();

	test('moves an overflowing URL and sections below the tool name', () => {
		const lines = WebFetch.renderCall({ url: 'https://example.com/a-long', sections: [0, 1] }, theme)
			.render(24)
			.map(strip);
		expect(lines[0]).toBe('WebFetch');
		expect(lines.slice(1).join('').trim()).toContain('https://example.com/a-long sections=[0, 1]');
	});

	test('keeps a short URL inline and counts sections when deciding fit', () => {
		const call = WebFetch.renderCall({ url: 'https://a.co', sections: [0] }, theme);
		expect(call.render(34).map(strip)).toEqual(['WebFetch https://a.co sections=[0]']);
		expect(call.render(33).map(strip)[0]).toBe('WebFetch');
	});

	test('wraps a moved URL and its options within the available width', () => {
		const lines = WebFetch.renderCall({ url: 'https://example.com/a-long', sections: [0, 1] }, theme)
			.render(24)
			.map(strip);
		expect(lines.slice(1).every((line) => line.length <= 24)).toBe(true);
	});
});

describe('WebFetch result rendering', () => {
	const { WebFetch } = tools();

	test('markdown body styles come from pi md tokens, not hand-mapped roles', () => {
		const raw = 'body with **bold**\n\n---\n\n- item one';
		const lines = render(WebFetch, raw, true, 60);
		// mdHr/mdListBullet resolve to 256-color codes from the real theme; hand mapping would emit our fake SGRs
		expect(lines.join('\n')).toContain('\u001b[38;5;');
	});

	test('inline markdown renders: bold without asterisks, link without brackets', () => {
		const raw = 'some body with **Demonstrated:** gain and [the paper](https://arxiv.org/abs/1) here';
		const lines = render(WebFetch, raw, true, 60);
		const body = strip(lines.join(''));
		expect(body).toContain('Demonstrated:');
		expect(body).not.toContain('**');
		expect(body).toContain('the paper');
		expect(body).not.toContain('[the paper]');
		expect(body).not.toContain('](https://arxiv.org');
	});

	test('indices block renders uniform dim italic: no stacking, no muted, no asterisk markers', () => {
		const raw = [
			'# Page Title',
			'indices - 0 - 1 sections',
			'- 0 Intro section heading',
			'## [0] Intro section heading',
			'some body text',
		].join('\n');
		const lines = render(WebFetch, raw, true, 60);
		const header = lines.find((l) => strip(l).startsWith('indices -'));
		const bullet = lines.find((l) => strip(l).startsWith('- 0 '));
		for (const l of [header!, bullet!]) {
			expect(l).toContain('\u001b[2m');
			expect(l).toContain('\u001b[3m');
			expect(l).not.toContain('\u001b[90m');
			expect(l).not.toContain('\u001b[31m');
		}
		expect(strip(bullet!).trimEnd()).toBe('- 0 Intro section heading');
	});

	test('collapsed output is empty and expansion shows full formatted output', () => {
		const raw = [
			'# Page Title',
			'indices - 0 - 4 sections',
			'- *0* Intro section heading',
			'## [0] Intro section heading',
			'some body text that is reasonably long so it wraps across the preview lines area here',
			'',
			'## [1] Another heading',
			'more body content for the second section to fill preview space',
		].join('\n');
		const collapsed = render(WebFetch, raw, false, 60);
		const expanded = render(WebFetch, raw, true, 60);
		expect(collapsed.map(strip).join('').trim()).toBe('');
		expect(expanded.some(isHint)).toBe(false);
		expect(expanded.length).toBeGreaterThan(7);
	});

	test('expanded output keeps colorizedResult styling (accent headings, dim italic indices block)', () => {
		const raw = [
			'# Page Title',
			'indices - 0 - 1 sections',
			'- 0 Intro section heading',
			'## [0] Intro section heading',
			'some body text',
		].join('\n');
		const lines = render(WebFetch, raw, true, 60);
		expect(anyContain(lines, '\u001b[31m')).toBe(true); // ## [n] heading accent via colorLine
		expect(anyContain(lines, '\u001b[2m')).toBe(true); // indices block dim
		expect(lines.some((l) => l.includes('\u001b[3m'))).toBe(true); // indices block italic
	});

	test('fetch headers stay accent while search headlines go bold — same shape, different contract', () => {
		const web = tools().WebSearch;
		const fetch = tools().WebFetch;
		const searchLines = render(web, '## 1. Some Title\n', true, 60);
		const fetchLines = render(fetch, '## [1] Some Title\n', true, 60);
		expect(anyContain(searchLines, '\u001b[1m')).toBe(true);
		expect(anyContain(fetchLines, ACCENT)).toBe(true);
		expect(anyContain(fetchLines, '\u001b[2m')).toBe(false);
	});

	test('search headline renders bold, not accent', () => {
		const web = tools().WebSearch;
		const lines = render(web, '## 1. Some Title\n', true, 60);
		expect(anyContain(lines, '\u001b[1m')).toBe(true);
		expect(anyContain(lines, ACCENT)).toBe(false);
	});

	test('engines line colors per-engine: success green, failure red, base muted', () => {
		const web = tools().WebSearch;
		const lines = render(web, 'engines ✓ a ✓ b ✗ tavily:432 · retried as "x"\n', true, 60);
		const line = lines.find((l) => strip(l).startsWith('engines'));
		expect(line).toContain('\u001b[32m✓ a');
		expect(line).toContain('\u001b[91m✗ tavily:432');
		expect(line).toContain('\u001b[90mengines ');
		expect(line).toContain('\u001b[90m · retried as "x"');
	});

	test('wrapped title continuation that starts with a number keeps headline styling', () => {
		const web = tools().WebSearch;
		const lines = render(web, '## 1. ' + '1999. '.repeat(15) + '\n   meta\n', true, 40);
		const cont = lines.filter((l) => /^\s{6,}1999/.test(strip(l)));
		expect(cont.length).toBeGreaterThan(0);
		for (const l of cont) {
			expect(l).toContain('\u001b[1m');
			expect(l).not.toContain(DIM);
			expect(l).not.toContain('\u001b[3m');
		}
	});

	test('search meta and snippet lines render muted', () => {
		const web = tools().WebSearch;
		const lines = render(web, '## 1. T\n   https://a.example/ · 2026-01-01\n   snippet body here\n', true, 60);
		const meta = lines.find((l) => strip(l).includes('https://a.example/'));
		const snip = lines.find((l) => strip(l).includes('snippet body'));
		expect(meta).toContain('\u001b[90m');
		expect(snip).toContain('\u001b[90m');
	});

	test('wrapped title continuation stays bold headline, not dim', () => {
		const web = tools().WebSearch;
		const long = '## 1. ' + 'word '.repeat(40);
		const lines = render(web, `${long}\n   meta\n`, true, 40);
		const cont = lines.filter((l) => /^\s{6,}/.test(strip(l)));
		expect(cont.length).toBeGreaterThan(0);
		for (const l of cont) {
			expect(l).toContain('\u001b[1m');
			expect(l).not.toContain(DIM);
		}
	});

	test('engines status line renders muted', () => {
		const web = tools().WebSearch;
		const lines = render(web, 'engines ✓ a ✓ b\n', true, 60);
		expect(anyContain(lines, '\u001b[90m')).toBe(true);
		expect(anyContain(lines, DIM)).toBe(false);
	});

	test('no-results line renders warning', () => {
		const web = tools().WebSearch;
		const lines = render(web, 'No results. Broaden the query.\n', true, 60);
		expect(anyContain(lines, '\u001b[33m')).toBe(true);
	});

	test('search engine-status line renders muted', () => {
		const web = tools().WebSearch;
		const lines = render(web, 'engines ✓ a ✓ b ✗ tavily:432\n', true, 60);
		expect(anyContain(lines, '\u001b[90m')).toBe(true);
	});
});
