/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
import type { FusedHit } from './fuse';
import { hostOf } from './urls';

const SNIPPET_MAX = 240;
const CHAPTER_TITLE_MAX = 100;
const ERROR_SNIP = 40;
const DEFAULT_WRAP = 100;
const MAX_WRAP = 240;

interface ErroredEngine {
	engine: string;
	error: string;
}

export interface SearchView {
	hits: FusedHit[];
	enginesUsed: string[];
	errored: ErroredEngine[];
	fatal?: { engine: string; error: string };
	retryNote?: string;
}

function fmtSnippet(s: string, max: number): string {
	const t = s.replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max) + '…' : t;
}

function cleanSnippet(s: string): string {
	return s
		.replace(/\\(.)/g, '$1')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/\[\[\d+\]\]\([^)]*\)\)?/g, '')
		.replace(/\[\[\d+\]\]/g, '')
		.replace(/\(https?:\/\/[^)]*\)/g, ' ')
		.replace(/#{2,6}\s+/g, '')
		.replace(/\|/g, ' ')
		.replace(/(^|\s)-+(?=\s|$)/g, '$1')
		.replace(/(^|[()?!:;])\s?\d{1,2}:\d{2}\s+/g, '$1 ')
		.replace(/\(\s*\)/g, '')
		.replace(/\((?=[0-9+\-–·\s]*[+\-–·])[0-9+\-–·\s]*\)/g, ' ')
		.replace(/\d{1,4}[KM]?\s*•\s*\d{1,4}(?:mo|d|w|y|h)\s+ago/gi, ' ')
		.replace(/\s+([?:!;])/g, '$1')
		.replace(/(^|\s)([*]{1,3}|_{1,2}|`)(\S(?:[^*`_]*\S)?)\2(?=\s|$|[.,;:!?)]|\b)/g, '$1$3')
		.replace(/\s+/g, ' ')
		.trim();
}

function stripSiteSuffix(title: string, host: string): string {
	const m = /^(.{3,})\s+[|–—-]\s+([^|–—-]{2,40})$/.exec(title.trim());
	if (!m) return title;
	const suffix = m[2].trim();
	const head = m[1].trim();
	const hostBase = host.replace(/^www\./, '').split('.')[0];
	if (host && suffix.toLowerCase().includes(hostBase)) return head;
	if (suffix.length <= 25 && !/\s/.test(suffix)) return head;
	return title;
}

function normalizeHitDate(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const t = Date.parse(raw);
	if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
	const rel = /^(\d+)\s*(m|min|minute|minutes|h|hour|hours|d|day|days|w|week|weeks|mo|month|months)\b/i.exec(
		raw.trim(),
	);
	if (rel) {
		const n = parseInt(rel[1], 10);
		const unit = rel[2].toLowerCase();
		const ms = unit.startsWith('h')
			? 3_600_000
			: unit.startsWith('mo')
				? 2_592_000_000
				: unit.startsWith('m')
					? 60_000
					: unit.startsWith('d')
						? 86_400_000
						: 604_800_000;
		return new Date(Date.now() - n * ms).toISOString().slice(0, 10);
	}
	if (/^yesterday$/i.test(raw.trim())) return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
	return undefined;
}

function formatEvidence(r: FusedHit): string {
	if (!r.engineRanks?.length) return r.engines.length > 1 ? ` ← ${r.engines.length} engines` : '';
	if (r.engineRanks.length === 1) return ` ⇐ ${r.engineRanks[0].engine}#${r.engineRanks[0].rank}`;
	const shown = r.engineRanks
		.slice(0, 6)
		.map((e) => `${e.engine}#${e.rank}`)
		.join(', ');
	const rest = r.engineRanks.length > 6 ? `, +${r.engineRanks.length - 6} more` : '';
	return ` ⇐ ${shown}${rest}`;
}

function cleanTitle(s: string, host: string): string {
	return stripSiteSuffix(cleanSnippet(s), host).replace(/\s+[—–]\s+/g, ': ');
}

function chapterTitle(r: FusedHit): string {
	return fmtSnippet(cleanTitle(r.title, hostOf(r.url)), CHAPTER_TITLE_MAX) || r.url;
}

export type WrappedKind = 'chapter';

export function wrappedLineKind(plain: string): WrappedKind | undefined {
	return /^ {6,}\S/.test(plain) ? 'chapter' : undefined;
}

function statusLine(v: SearchView): string {
	const failed = new Set(v.errored.map((e) => e.engine));
	const ok = v.enginesUsed.filter((e) => !failed.has(e)).map((e) => `✓ ${e}`);
	const bad = v.errored.map((e) => {
		const status = /HTTP\s+(\d{3})/i.exec(e.error)?.[1];
		return status ? `✗ ${e.engine}:${status}` : `✗ ${e.engine}: ${e.error.slice(0, ERROR_SNIP)}`;
	});
	return `engines ${[...ok, ...bad].join(' ')}`;
}

export function buildSearchText(v: SearchView, wrapWidth?: number): string {
	const width = Math.max(40, Math.min(MAX_WRAP, wrapWidth ?? DEFAULT_WRAP));
	if (!v.hits.length) {
		return v.fatal ? `No results: ${v.fatal.error}\n` : `No results. Broaden the query.\n`;
	}
	let text = statusLine(v);
	if (v.retryNote) text += ` · ${v.retryNote}`;
	text += '\n';
	v.hits.forEach((r, i) => {
		const title = chapterTitle(r);
		const snippet = fmtSnippet(cleanSnippet(r.snippet), SNIPPET_MAX);
		const via = formatEvidence(r).trim();
		const when = normalizeHitDate(r.date);
		let meta = r.url;
		if (when) meta += ` · ${when}`;
		if (via) meta += ` ${via}`;
		text += `\n## ${i + 1}. ${title}\n`;
		text += `   ${meta}\n`;
		if (snippet) text += `   ${snippet}\n`;
	});
	return wrapAll(text, width);
}

export function wrapAll(text: string, width: number): string {
	return text
		.split('\n')
		.map((l) => wrapLine(l, width))
		.join('\n');
}

function wrapLine(line: string, width: number): string {
	if (line.length <= width) return line;
	const body = line;
	const m = /^(##\s*\d+\.\s+|\s*\d+\.\s+|\s*)/.exec(body);
	const head = m?.[1] ?? '';
	const indent = head.replace(/\S/g, ' ');
	const words = body.slice(head.length).split(' ');
	const limit = width - indent.length;
	const out: string[] = [];
	let cur = '';
	for (const word of words) {
		if (!word) continue;
		const fits = cur ? cur.length + 1 + word.length <= limit : word.length <= limit;
		if (fits) {
			cur = cur ? `${cur} ${word}` : word;
			continue;
		}
		if (cur) {
			out.push(cur);
			cur = '';
		}
		if (word.length > limit) {
			for (const chunk of breakToken(word, limit)) {
				if (cur) {
					out.push(cur);
					cur = '';
				}
				cur = chunk;
			}
		} else {
			cur = word;
		}
	}
	if (cur) out.push(cur);
	const lines = out.map((l, i) => (i ? indent + l : head + l));
	return lines.join('\n');
}

function breakToken(token: string, limit: number): string[] {
	const out: string[] = [];
	let from = 0;
	while (token.length - from > limit) {
		let cut = from + limit;
		for (let i = cut - 1; i > from; i--) {
			if (i < token.length && /[/\-_.?=&]/.test(token[i])) {
				cut = i + 1;
				break;
			}
		}
		out.push(token.slice(from, cut));
		from = cut;
	}
	out.push(token.slice(from));
	return out;
}
