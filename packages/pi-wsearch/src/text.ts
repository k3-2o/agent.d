/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
/**
 * Pure text pipeline: entity decoding, HTML → block text, junk/boilerplate
 * filters, section slicing. No I/O and no config — every function maps text
 * to text. Orchestration (fetch, reader chain, archive) lives in scrape.ts.
 */
import { headScan, treeToMarkdownish } from './dom';

export const DEFAULT_SECTION_CAP = 3000;

const SHORT_LINE_JOIN = 28;
const NAV_LABEL_MAX = 40;
const NAV_BLOCK_MAX = 90;
const OUTLINE_CAP = 20;
const OUTLINE_LINE_MAX = 90;
const MIN_OUTLINE_FOR_ECHO = 3;
const SECTION_MIN = 12;
const MAX_JOINED_SECTIONS = 12;
const TRUNCATED_MARKER = '\n…[truncated]';

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: '\u00a0',
	ndash: '–',
	mdash: '—',
	hellip: '…',
	copy: '©',
	reg: '®',
	trade: '™',
	laquo: '«',
	raquo: '»',
	lsquo: '‘',
	rsquo: '’',
	ldquo: '“',
	rdquo: '”',
	bull: '•',
	middot: '·',
	deg: '°',
	plusmn: '±',
	times: '×',
	divide: '÷',
	frac12: '½',
	sup2: '²',
	sup3: '³',
	ensp: ' ',
	emsp: ' ',
	thinsp: ' ',
};

export function decodeHtmlEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body: string) => {
		if (body[0] === '#') {
			const hex = body[1] === 'x' || body[1] === 'X';
			const n = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
			if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return m;
			try {
				return String.fromCodePoint(n);
			} catch {
				return m;
			}
		}
		return NAMED_ENTITIES[body.toLowerCase()] ?? m;
	});
}

export function stripToAscii(s: string): string {
	return s
		.replace(/\u00a0/g, ' ')
		.replace(/\u200b/g, '')
		.replace(/\r/g, '');
}

const PAYWALL_CLASS_RE =
	/class="[^"]*(?:fc-ab-root|metering-modal|paywall|pw-overlay|subscription-overlay|regwall)[^"]*"/i;
const PAYWALL_ID_RE = /id="[^"]*(?:paywall|metering|pay-overlay)[^"]*"/i;
const PAYWALL_META_RE =
	/<meta[^>]+(?:property|name)=["'](?:isAccessibleForFree|tunnel:[^"']*paywall)["'][^>]+content=["'](?:false|yes)["']/i;

export function extractHtml(html: string): {
	title: string;
	text: string;
	publishedAt?: string;
	paywalled: boolean;
} {
	const paywalled = PAYWALL_CLASS_RE.test(html) || PAYWALL_ID_RE.test(html) || PAYWALL_META_RE.test(html);
	const { title, publishedAt } = headScan(html);
	let h = treeToMarkdownish(html).replace(/\uE000/g, '\n');
	h = stripToAscii(decodeHtmlEntities(h));
	const lines = h
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l.length > 0 && !/^•\s*$/.test(l))
		.filter((l) => !(/^[-*•]\s/.test(l) && isNavBullet(l)))
		.filter((l) => !/^#{1,6}\s*$/.test(l))
		.map((l) => (/^[-*•]\s{2,}/.test(l) ? l.replace(/^[-*•]\s+/, '').replace(/\s{2,}/g, ' ') : l))
		.filter((l) => !(l.length < 120 && isPromo(l)));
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
		if (l.length < SHORT_LINE_JOIN && blank < 2) {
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

const NAV_LABEL_RE =
	/^(home|menu|about( us)?|docs?|documentation|downloads?|license|licence|support|purchase|buy|pricing|search|login|log ?in|sign ?(in|up|out)|register|account|blog|news|contact|careers?|jobs|store|shop|forum|community|tutorials?|api|guide|guides|reference|examples?|faq|help|terms|privacy|cookies?|sitemap|rss|changelog|releases?|twitter|facebook|github|discord|youtube|linkedin|mastodon|x)$/i;

const TLDR_JUNK_RE =
	/^(skip to|jump to|table of contents|related (articles|posts|links)|share this|back to top|sign (in|up| out)|subscribe to|newsletter|follow (us|@)|menu|navigation|breadcrumbs\b|tags:|categories:|©|all rights reserved|privacy policy|terms of (use|service)|cookie|cookies|accept )/i;

function isBoilerplate(block: string): boolean {
	const t = block.trim();
	const words = t.split(/\s{2,}|\s*[|·>]\s*|\s+/).filter(Boolean);
	if (t.length < NAV_BLOCK_MAX && words.length >= 2 && words.every((w) => NAV_LABEL_RE.test(w.trim()))) return true;
	if (t.length < 120 && TLDR_JUNK_RE.test(t)) return true;
	const links = t.match(/\[[^\]]+\]\([^)]+\)/g) ?? [];
	if (links.length) {
		const rest = t.replace(/\[[^\]]+\]\([^)]+\)/g, '').trim();
		if (rest.length === 0) return true;
		if (rest.length < 8 && links.length >= 3) return true;
	}
	return false;
}

function isNavBullet(line: string): boolean {
	const t = line
		.replace(/^[-*•]\s*/, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (!t) return true;
	if (t.length > NAV_LABEL_MAX) return false;
	const words = t.split(/\s{2,}|\s*[|·>]\s*/).filter(Boolean);
	if (words.length > 1) return words.every((w) => NAV_LABEL_RE.test(w.trim()));
	return NAV_LABEL_RE.test(t);
}

function scrubNavBullets(text: string): string {
	const kept = text.split('\n').filter((l) => !/^[-*•]\s/.test(l) || !isNavBullet(l));
	return kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

function normHeading(s: string): string {
	return s
		.replace(/^[#\d.\s]+/, '')
		.replace(/[^a-z0-9 ]/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

function isOutlineEcho(block: string, outline: string[]): boolean {
	if (outline.length < MIN_OUTLINE_FOR_ECHO) return false;
	const trimmed = block.trim();
	if (/\btable of contents\b/i.test(trimmed) && trimmed.length < 80) return true;
	const heads = outline.map(normHeading).filter(Boolean);
	const raw = trimmed
		.split('\n')
		.flatMap((l) => l.split(/(?=\d+(?:\.\d+)*\.\s)/))
		.map((l) => l.replace(/^[-*•]?\s*\d*\.?\s*/, '').trim())
		.filter((l) => l.length > 2 && l.length < OUTLINE_LINE_MAX);
	if (raw.length < MIN_OUTLINE_FOR_ECHO) return false;
	const hit = (l: string): boolean => {
		const n = normHeading(l);
		return heads.some((h) => h === n || h.startsWith(`${n} `) || n.startsWith(`${h} `));
	};
	return raw.filter(hit).length / raw.length >= 0.6;
}

const PROMO_STRONG = [
	/become a (?:premium )?member/i,
	/unlock exclusive/i,
	/go premium/i,
	/upgrade to (?:the )?premium/i,
	/your membership journey/i,
	/stay on the cutting edge/i,
	/enter your email below/i,
	/by submitting your information/i,
	/sign (?:up|you up) (?:for|to) (?:our )?(?:free )?newsletter/i,
	/subscribe to (?:our )?newsletter/i,
	/get the [a-z][a-z ]{2,40}newsletter/i,
	/limited-?time (?:premium )?offer/i,
	/choose how you want to join/i,
	/explore (?:our )?(?:premium|pro)\b/i,
	/^email newsletter\b/i,
	/^your \(?[\w\s-]+\)? email$/i,
	/^IE \d+ is not supported/i,
	/for an optimal experience visit our site/i,
	/^skip to (?:content|main)/i,
	/^for subscribers$/i,
	/^subscriber (?:only|exclusive)$/i,
	/^[A-Z][A-Z0-9 &'’-]{5,50}$/,
	/\|\s*[A-Z][\w'’&. ]{2,40}\s+\|\s*[A-Z][\w'’&. ]{2,40}\s+News\s*$/,
	/^(?:[A-Z][\w'’.\- ]{2,30}\s+\/\s+)?(?:via )?(?:Getty Images(?:\s+file)?|AP(?: Photo)?|Reuters|Xinhua(?:[\s\w/]+)?|AFP|Bloomberg(?: Photo)?|The Associated Press|NBC(?: News)? via|CNN Wire|Sipa USA|AP Photo\/[^,]{2,40})[\s.]*$/i,
	/^\d+\s*(?:s|sec|seconds?|m|min|minutes?|h|hr|hours?|d|day|days|w|weeks?)\s+ago[\s.]*$/i,
	/^(?:updated|published)\s+(?:just\s+now|\d+\s*\w+\s+ago)$/i,
	/^\d+\s+(?:hours?|minutes?)\s+ago$/i,
	/get started with free access/i,
	/premium (?:newsletter|articles?|membership|features|offer)/i,
	/sign[- ]?up (?:was|is) successful/i,
	/we use cookies[^.]*(?:to (?:improve|enhance|personalize|analyse|analyze))/i,
	/^by continuing (?:to use|to browse)/i,
	/^(?:accept|allow) (?:all|selected|necessary)/i,
	/^(?:manage|customize|consent) (?:preferences|settings|choices)/i,
	/^this (?:site|website) uses (?:cookies|essential cookies)/i,
];
const PROMO_CTA_RE =
	/\b(?:newsletter|membership|club membership|premium member|sign ?up|subscribe|unlock|upgrade|cancel anytime|limited-?time|free trial|join now|join today)\b/gi;

function isPromo(t: string): boolean {
	if (PROMO_STRONG.some((r) => r.test(t))) return true;
	return (t.match(PROMO_CTA_RE) ?? []).length >= 2;
}

const BOILERPLATE_HEADING =
	/^(?:site |main |global |primary )?(?:navigation(?: menu| bar| links)?|menu|sidebar|footer|header|contents?|related topics|quick search|site index|breadcrumbs?|personal tools|namespaces|views|user links|wiki tools|languages|repository navigation|in other(?: languages| projects)|print\/export|navigation menu)$/i;

function isBoilerplateHeading(name: string): boolean {
	return BOILERPLATE_HEADING.test(name.trim());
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
					if (isBoilerplateHeading(name) || isPromo(name)) continue;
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
		if (isBoilerplate(b) || isPromo(b)) continue;
		if (isOutlineEcho(b, outlineNames)) continue;
		const hm = HEADING_LINE_RE.exec(b);
		if (hm) {
			const name = hm[2].trim();
			if (isBoilerplateHeading(name) || isPromo(name)) continue;
			if (cur.trim()) sections.push(cur.trim());
			const depth = hm[1].length;
			const rest = (hm[3] ?? '').replace(/^[\n\s]+/, '');
			cur = `${'#'.repeat(depth)} ${name}` + (rest ? `\n${rest}` : '') + '\n';
			if (outlineNames.length < OUTLINE_CAP) outlineNames.push(name.replace(/\s+/g, ' ').slice(0, 90));
			continue;
		}
		cur += `${scrubNavBullets(b)}\n\n`;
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
		parts.forEach((p, k) => {
			outline.push(k === 0 ? name : `${name} (cont. ${k})`);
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

/** Whole-line news junk in reader output: photo credits, carousel markers,
 * video durations, relative-time chips. Prose lines are untouched. */
const READER_JUNK_LINE_RE = [
	// bare credits: "REUTERS/Sofiia Gatilova", "AP Photo/John Smith"
	/^(?:reuters|ap photo|getty images|afp|epa)\/(?:[a-z0-9][\w.' -]{1,80})$/i,
	// handout/file photo tags at line end: "…REUTERS/Rachel Wisniewski/File Photo"
	/\/(?:file|handout)\s+photo\s*\.*$/i,
	// carousel markers: "Item 1 of 15"
	/^item\s+\d{1,3}\s+of\s+\d{1,3}\s*$/i,
	// video durations: "0:48"
	/^\d{1,3}:\d{2}$/,
	// relative-time chips: "* 1 hour ago", "just now", "yesterday"
	/^[*\-–—]?\s*(?:just now|today|yesterday|\d+\s*(?:m|min(?:ute)?s?|hrs?|h|hours?|d|days?|w|weeks?)\s*ago\.?)\s*$/i,
];

const NOT_FOUND_DOC_RE =
	/(?:page|url|requested page|webpage)[^.]{0,40}(?:not found|not be found|cannot be found|does not exist|doesn't exist|no longer exists|error 404|404 error|404 not found)|we (?:couldn't|could not|can't) find(?: the)? (?:page|requested|article|that)|it looks like there isn't a page/i;

/** Best-effort scrub of reader markdown (news sites leak credits/captions). */
export function cleanReaderMarkdown(markdown: string): string {
	const out: string[] = [];
	let inFence = false;
	for (const line of markdown.split('\n')) {
		if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
		const t = line.trim();
		if (!inFence && t && t.length <= 200 && READER_JUNK_LINE_RE.some((re) => re.test(t))) continue;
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
