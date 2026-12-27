/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential loops: order and retry state are load-bearing */
/**
 * Pure text pipeline: entity decode, HTML → block text, junk filters, section
 * slicing. No I/O, no config — orchestration lives in scrape.ts.
 */
import { headScan, treeToMarkdownish } from './dom';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

export const DEFAULT_SECTION_CAP = 3000;

const OUTLINE_CAP = 20;
const MIN_OUTLINE_FOR_ECHO = 3;
const SECTION_MIN = 12;
const MAX_JOINED_SECTIONS = 12;
const TRUNCATED_MARKER = '\n…[truncated]';

const PAYWALL_CLASS_RE =
	/class="[^"]*(?:fc-ab-root|metering-modal|paywall|pw-overlay|subscription-overlay|regwall)[^"]*"/i;
const PAYWALL_ID_RE = /id="[^"]*(?:paywall|metering|pay-overlay)[^"]*"/i;
const PAYWALL_META_RE =
	/<meta[^>]+(?:property|name)=["'](?:isAccessibleForFree|tunnel:[^"']*paywall)["'][^>]+content=["'](?:false|yes)["']/i;

const NAV_BULLET_MAX = 25;

const FRONT_MATTER_LINE_RE = /^(?:title|description|published|author|date|updated|tags|categories):\s*\S/i;

function hasNavLikeList(html: string): boolean {
	const { document } = parseHTML(html);
	const lists = [...document.querySelectorAll('ul, ol')];
	return lists.some((ul) => {
		const items = [...ul.querySelectorAll('li')];
		if (items.length < 3) return false;
		const links = items.filter((li) => li.querySelector('a'));
		const linked = links.length === items.length;
		const terse = items.every((li) => (li.textContent ?? '').trim().split(/\s+/).length <= 2);
		return linked || terse;
	});
}

export function stripToAscii(s: string): string {
	return s
		.replace(/\u00a0/g, ' ')
		.replace(/\u200b/g, '')
		.replace(/\r/g, '');
}

function readerHtml(html: string, baseUri: string): string | undefined {
	const { document } = parseHTML(html);
	const article = new Readability(document, { charThreshold: 25 }).parse();
	if (!article?.content) return undefined;
	const { document: parsed } = parseHTML(article.content);
	parsed.querySelectorAll('nav, header, aside, footer').forEach((n) => n.remove());
	return parsed.documentElement.innerHTML;
}

export function decodeHtmlEntities(s: string): string {
	if (!s.includes('&')) return s;
	const { document } = parseHTML(`<div>${s.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</div>`);
	return document.querySelector('div')?.textContent ?? s;
}

export function extractHtml(html: string): {
	title: string;
	text: string;
	publishedAt?: string;
	paywalled: boolean;
} {
	const paywalled = PAYWALL_CLASS_RE.test(html) || PAYWALL_ID_RE.test(html) || PAYWALL_META_RE.test(html);
	const { title, publishedAt } = headScan(html);
	const reader = readerHtml(html, '');
	const listIsNav = !reader && hasNavLikeList(html);
	let h = (reader ? treeToMarkdownish(reader) : treeToMarkdownish(html)).replace(/\uE000/g, '\n');
	h = stripToAscii(decodeHtmlEntities(h));
	const lines = h
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l.length > 0 && !/^•\s*$/.test(l))
		.filter((l) => !(listIsNav && /^•\s/.test(l) && l.length <= NAV_BULLET_MAX))
		.filter((l) => !FRONT_MATTER_LINE_RE.test(l))
		.filter((l) => !/^#{1,6}\s*$/.test(l))
		.map((l) => (/^[-*•]\s{2,}/.test(l) ? l.replace(/^[-*•]\s+/, '').replace(/\s{2,}/g, ' ') : l));
	const out: string[] = [];
	let blank = 0;
	for (const l of lines) {
		if (l.startsWith('#')) {
			if (out.length) out.push('');
			out.push(l);
			blank = 0;
			continue;
		}
		if (out.length === 0 || /^#{1,6} /.test(out[out.length - 1])) {
			out.push(l);
			blank = 0;
			continue;
		}
		if (/^[-*•]\s|^\d{1,2}[.)]\s/.test(l) && l.length < 80) {
			const prev = out[out.length - 1];
			if (prev && /^[-*•]\s|^\d{1,2}[.)]\s/.test(prev)) out.push(l);
			else {
				out.push('');
				out.push(l);
			}
			blank = 0;
			continue;
		}
		if (l.length < 28 && blank < 2) {
			out[out.length - 1] += ` ${l}`;
			blank++;
			continue;
		}
		out.push('');
		out.push(l);
		blank = 0;
	}
	return { title, publishedAt, paywalled, text: out.join('\n').replace(/\n{3,}/g, '\n\n') };
}

function normHeading(s: string): string {
	return s
		.replace(/^[#\d.\s]+/, '')
		.replace(/[^a-z0-9 ]/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

function splitSection(s: string, sectionCap: number): string[] {
	const hm = /^(#{1,6})\s+([^\n]+)/.exec(s);
	const partHead = hm ? `${'#'.repeat(hm[1].length)} ${hm[2].trim()}\n\n` : '';
	const floor = Math.min(partHead.length + 1, sectionCap);
	const parts: string[] = [];
	let rest = s;
	for (;;) {
		if (rest.length <= sectionCap) {
			parts.push(rest);
			return parts;
		}
		const cut = rest.slice(0, sectionCap);
		let at = cut.lastIndexOf('\n\n');
		if (at < floor) at = cut.lastIndexOf(' ');
		if (at < floor) at = sectionCap;
		const used = Math.min(at, rest.length - 1);
		parts.push(rest.slice(0, used).replace(/\s+$/, ''));
		rest = partHead + rest.slice(used).trimStart();
	}
}

const HEADING_LINE_RE = /^(#{1,6})\s+([^\n]+)([\s\S]*)$/;

const ECHO_MIN_ITEMS = 3;
const ECHO_ITEM_MAX = 90;
const ECHO_MATCH_RATIO = 0.6;

function isOutlineEcho(block: string, outline: string[]): boolean {
	if (outline.length < ECHO_MIN_ITEMS) return false;
	const heads = outline.map(normHeading).filter(Boolean);
	const items = block
		.trim()
		.split('\n')
		.flatMap((l) => l.split(/(?=\d+(?:\.\d+)*\.\s)/))
		.map((l) => l.replace(/^[-*•]?\s*\d*\.?\s*/, '').trim())
		.filter((l) => l.length > 2 && l.length < ECHO_ITEM_MAX);
	if (items.length < ECHO_MIN_ITEMS) return false;
	const hit = (l: string): boolean => {
		const n = normHeading(l);
		return heads.some((h) => h === n || h.startsWith(`${n} `) || n.startsWith(`${h} `));
	};
	return items.filter(hit).length / items.length >= ECHO_MATCH_RATIO;
}

function isJunkBlock(block: string): boolean {
	const t = block.trim();
	if (t.length >= 300) return false;
	return (
		MARKDOWN_LINK_FARM_RE.test(t) ||
		PROMO_NAG_RE.test(t) ||
		NEWSLETTER_PITCH_RE.test(t) ||
		READER_JUNK_LINE_RE.some((re) => re.test(t))
	);
}

export function sliceSections(
	text: string,
	sectionCap = DEFAULT_SECTION_CAP,
	docTitle = '',
): { outline: string[]; sections: string[]; continued: number[] } {
	const titleEcho = docTitle ? normHeading(docTitle) : '';
	const blocks = text.replace(/\n{3,}/g, '\n\n').split('\n\n');
	const sections: string[] = [];
	const outlineNames: string[] = [];
	const seenParas = new Set<string>();
	let cur = '';
	let lastBlock = '';
	for (const b of blocks) {
		const tb = b.trim();
		if (!tb || tb === lastBlock) continue;
		lastBlock = tb;
		if (!tb.startsWith('#')) {
			const paraKey = tb.replace(/\s+/g, ' ').toLowerCase();
			if (seenParas.has(paraKey)) continue;
			seenParas.add(paraKey);
		} else {
			const hm = HEADING_LINE_RE.exec(tb);
			const body = (hm?.[3] ?? '').trim();
			if (body) {
				const paraKey = body.replace(/\s+/g, ' ').toLowerCase();
				if (seenParas.has(paraKey)) {
					const name = hm![2].trim();
					const depth = hm![1].length;
					if (cur.trim()) sections.push(cur.trim());
					cur = `${'#'.repeat(depth)} ${name}\n`;
					if (outlineNames.length < OUTLINE_CAP) outlineNames.push(name.replace(/\s+/g, ' ').slice(0, 90));
					continue;
				}
				seenParas.add(paraKey);
			}
		}
		if (titleEcho && normHeading(tb) === titleEcho) continue;
		if (isJunkBlock(b) || isOutlineEcho(b, outlineNames)) continue;
		const hm = HEADING_LINE_RE.exec(b);
		if (hm) {
			const name = hm[2].trim();
			if (cur.trim()) sections.push(cur.trim());
			const depth = hm[1].length;
			const rest = (hm[3] ?? '').replace(/^[\n\s]+/, '');
			cur = `${'#'.repeat(depth)} ${name}` + (rest ? `\n${rest}` : '') + '\n';
			if (outlineNames.length < OUTLINE_CAP) outlineNames.push(name.replace(/\s+/g, ' ').slice(0, 90));
			continue;
		}
		cur += `${b}\n\n`;
	}
	if (cur.trim()) sections.push(cur.trim());
	const pruned = sections.map((s) => {
		const paras = s.split(/\n\n/);
		const body = paras.filter((p) => {
			const nonHeading = p
				.split('\n')
				.filter((l) => !/^#{1,6} /.test(l))
				.join('\n');
			return !nonHeading.trim() || !isOutlineEcho(nonHeading, outlineNames);
		});
		return body.join('\n\n');
	});
	const capped: string[] = [];
	const continued: number[] = [];
	const outline: string[] = [];
	const lead = sections.length > 0 && !/^#{1,6} /.test(sections[0]);
	for (let i = 0; i < pruned.length; i++) {
		const s = pruned[i].trim();
		const headingOnly = /^#{1,6} [^\n]+$/.test(s);
		if (s.length < SECTION_MIN && !/^#{1,6} /.test(s)) continue;
		if (headingOnly && s.length < 120) continue;
		const hm = /^(#{1,6})\s+([^\n]+)/.exec(s);
		const own = hm ? hm[2].trim() : '(lead)';
		const base = hm ? (outlineNames[i - (lead ? 1 : 0)] ?? own) : '(lead)';
		const name = base.replace(/\s+/g, ' ').slice(0, 90);
		const parts = s.length <= sectionCap ? [s] : splitSection(s, sectionCap);
		const last = parts.length - 1;
		const firstWords = (s: string, n: number): string => {
			const clean = s
				.replace(/^#+\s+/, '')
				.replace(/[\n*`\]]/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();
			const cut = clean.split(' ').slice(0, n).join(' ');
			return cut.length < clean.length ? `${cut}…` : cut;
		};
		parts.forEach((p, k) => {
			const label =
				k === 0
					? name === '(lead)'
						? `(lead) · ${firstWords(p, 6)}`
						: name
					: `${name} (cont. ${k}) · ${firstWords(p, 6)}`;
			outline.push(label.slice(0, 110));
			if (k < last) continued.push(capped.length);
			const body =
				parts.length === 1 || k === last
					? p
					: `${p.replace(/\s+$/, '')}\n\n…(continues at outline index ${capped.length + 1})`;
			capped.push(body);
		});
	}
	return { outline, sections: capped, continued };
}

/** Whole-line news junk in reader output. Prose lines are untouched. */
const READER_JUNK_LINE_RE = [
	// "REUTERS/Sofiia Gatilova", "AP Photo/John Smith"
	/^(?:reuters|ap photo|getty images|afp|epa)\/(?:[a-z0-9][\w.' -]{1,80})$/i,
	// "…REUTERS/Rachel Wisniewski/File Photo"
	/\/(?:file|handout)\s+photo\s*\.*$/i,
	// "Item 1 of 15"
	/^item\s+\d{1,3}\s+of\s+\d{1,3}\s*$/i,
	// "0:48"
	/^\d{1,3}:\d{2}$/,
	// "* 1 hour ago", "just now"
	/^[*\-–—]?\s*(?:just now|today|yesterday|\d+\s*(?:m|min(?:ute)?s?|hrs?|h|hours?|d|days?|w|weeks?)\s*ago\.?)\s*$/i,
	// "Skip to content", "Related articles", "Back to top"
	/^(?:skip to (?:content|main)|related (?:articles|posts|links)|back to top|share this|follow (?:us|@)|table of contents|©|all rights reserved)$/i,
];

const MARKDOWN_LINK_FARM_RE = /^(?:\[[^\]]+\]\([^)]+\)\s*){3,}$/;
const PROMO_NAG_RE =
	/^(?:become a (?:premium )?member|unlock exclusive|go premium|upgrade to (?:the )?premium|enter your email below|sign (?:up|you up) (?:for|to) (?:our )?(?:free )?newsletter|subscribe to (?:our )?newsletter|we use cookies|by continuing (?:to use|to browse)|accept (?:all|selected|necessary)|this (?:site|website) uses (?:cookies|essential))/i;
const NEWSLETTER_PITCH_RE =
	/^(?:[A-Z][^\n]{10,200}:\s*)?[^\n]{0,160}(?:newsletter|email below|sign you up|submitting your information)[^\n]{0,160}$/i;

const NOT_FOUND_DOC_RE =
	/(?:page|url|requested page|webpage)[^.]{0,40}(?:not found|not be found|cannot be found|does not exist|doesn't exist|no longer exists|error 404|404 error|404 not found)|we (?:couldn't|could not|can't) find(?: the)? (?:page|requested|article|that)|it looks like there isn't a page/i;

/** Best-effort scrub of reader markdown (news sites leak credits/captions). */
export function cleanReaderMarkdown(markdown: string): string {
	const out: string[] = [];
	let inFence = false;
	for (const line of markdown.split('\n')) {
		if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
		const t = line.trim();
		const junk =
			!inFence &&
			t.length > 0 &&
			t.length <= 200 &&
			(READER_JUNK_LINE_RE.some((re) => re.test(t)) ||
				MARKDOWN_LINK_FARM_RE.test(t) ||
				PROMO_NAG_RE.test(t) ||
				NEWSLETTER_PITCH_RE.test(t));
		if (junk) continue;
		out.push(line);
	}
	return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** True for a 404-style reader stub; the chain skips it and tries the next backend. */
export function notFoundDoc(markdown: string): boolean {
	if (markdown.replace(/\s+/g, '').length > 500) return false;
	return NOT_FOUND_DOC_RE.test(markdown.slice(0, 300));
}

/** Compose outline + sections; the cap is honest (marker included). */
export function joinSections(
	outline: string[],
	sections: string[],
	maxChars: number,
): { text: string; truncated: boolean } {
	const parts: string[] = [];
	if (outline.length) parts.push(`Outline: ${outline.join(' | ')}`);
	for (const s of sections.slice(0, MAX_JOINED_SECTIONS)) parts.push(s);
	let out = parts.join('\n\n').replace(/\n{3,}/g, '\n\n');
	const truncated = out.length > maxChars;
	if (truncated) out = out.slice(0, maxChars - TRUNCATED_MARKER.length) + TRUNCATED_MARKER;
	return { text: out, truncated };
}
