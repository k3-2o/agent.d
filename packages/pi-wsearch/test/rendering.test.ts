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
const SIZE: Record<string, number> = { dim: 2, accent: 31, muted: 90, warning: 33, toolOutput: 96 };
/** Fake theme: distinct real SGR per style key. */
const theme = {
	fg: (code: string, s: string) => (code in SIZE ? esc(SIZE[code]!, s) : s),
	bold: (s: string) => esc(1, s),
	italic: (s: string) => esc(3, s),
} as never;

type CompiledTool = {
	name: string;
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
	(
		t.renderResult({ content: [{ type: 'text', text }] }, { expanded }, theme) as { render(w: number): string[] }
	).render(width);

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
					rrfScore: 0,
					finalScore: 1,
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

	test('expanded output keeps full per-line coloring (chapter accent, tag bold, index dim, meta default)', () => {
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
						rrfScore: 0,
						finalScore: 1,
						junk: false,
					},
					{
						title: 'ChapterTwo',
						url: 'https://example.com/2',
						snippet: 'more body',
						engines: ['serper'],
						engineRanks: [{ engine: 'serper', rank: 2 }],
						rrfScore: 0,
						finalScore: 1,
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
		// a ## chapter header renders accent
		expect(content.some((l) => strip(l).startsWith('## ') && l.includes(ACCENT))).toBe(true);
		// a TOC index row renders dim (existing behavior, preserved)
		expect(content.some((l) => /^\s*\d+\. /.test(strip(l)) && !l.startsWith('##') && l.includes(DIM))).toBe(true);
		expect(content.some((l) => !l.includes(DIM))).toBe(true);
	});
});

describe('WebFetch result rendering', () => {
	const { WebFetch } = tools();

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

	test('expanded output keeps colorizedResult styling (accent headings, italic outline indices)', () => {
		const raw = [
			'# Page Title',
			'indices - 0 - 1 sections',
			'- *0* Intro section heading',
			'## [0] Intro section heading',
			'some body text',
		].join('\n');
		const lines = render(WebFetch, raw, true, 60);
		expect(anyContain(lines, ACCENT)).toBe(true); // ## [n] heading accent
		expect(anyContain(lines, DIM)).toBe(true); // - *n* index dim per colorLine
		expect(lines.some((l) => l.includes('\u001b[3m'))).toBe(true); // outline index italic
	});
});
