/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
/** Orchestration: validation, extraction, archive fallback, reader chain. */
import { getConfig, sanitizeError } from './config';
import { ABORT_ERROR } from './config';
import { HttpError, UnreadablePageError } from './errors';
import { isPrivateHost, validateUrl } from './urls';
import {
	localFetch,
	looksLikeHtml,
	remoteChain,
	isRawText,
	isLowQualityOutput,
	stripDataUriImages,
	type RemoteDoc,
	type Renderer,
} from './transport';
import { withTimeout } from './abortable';
import {
	cleanReaderMarkdown,
	decodeHtmlEntities,
	DEFAULT_SECTION_CAP,
	extractHtml,
	joinSections,
	notFoundDoc,
	sliceSections,
	stripToAscii,
} from './text';

const DEFAULT_MAX_CHARS = 12000;
const LOCAL_MIN_TEXT = 240;
const LOCAL_MIN_OUTPUT = 200;

function isPdf(contentType: string, body?: string): boolean {
	const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
	if (mime === 'application/pdf') return true;
	return body !== undefined && body.startsWith('%PDF-');
}

export interface ScrapeResult {
	url: string;
	title: string;
	renderer: Renderer;
	outline: string[];
	sections: string[];
	text: string;
	truncated: boolean;
	continued: number[];
	publishedAt?: string;
	paywalled?: boolean;
	validators?: { etag?: string; lastModified?: string };
	error?: string;
}

export interface ScrapeOptions {
	maxChars?: number;
	render?: 'auto' | 'local';
	allowPrivate?: boolean;
	signal?: AbortSignal;
	validators?: { etag?: string; lastModified?: string };
}

function emptyResult(url: URL, error: string): ScrapeResult {
	return {
		url: url.toString(),
		title: '',
		renderer: 'local',
		outline: [],
		sections: [],
		text: '',
		truncated: false,
		continued: [],
		error,
	};
}

function usableReaderDoc(markdown: string): boolean {
	const md = cleanReaderMarkdown(markdown);
	if (md.replace(/\s+/g, '').length < 100) return false;
	if (notFoundDoc(md)) return false;
	const { sections } = sliceSections(md);
	return sections.length > 0;
}

async function tryLocal(
	url: URL,
	render: 'auto' | 'local',
	signal: AbortSignal | undefined,
	maxChars: number,
	validators?: { etag?: string; lastModified?: string },
): Promise<ScrapeResult | 'not-modified' | undefined> {
	const cond = await localFetch(url, signal, validators);
	if (cond.notModified) return 'not-modified';
	const { body, contentType } = cond;
	let title = '';
	let text: string;
	let publishedAt: string | undefined;
	let paywalled = false;
	if (isRawText(contentType)) {
		text = stripToAscii(decodeHtmlEntities(body));
	} else {
		const extracted = extractHtml(body);
		title = extracted.title;
		text = extracted.text;
		publishedAt = extracted.publishedAt;
		paywalled = extracted.paywalled;
	}
	const { outline, sections, continued } = sliceSections(text, DEFAULT_SECTION_CAP, title);
	const { text: out, truncated } = joinSections(outline, sections, maxChars);
	if (render === 'auto' && text.length < LOCAL_MIN_TEXT) return undefined;
	if (render === 'auto' && (sections.length === 0 || out.length < LOCAL_MIN_OUTPUT || isLowQualityOutput(out))) {
		return undefined;
	}
	return {
		url: url.toString(),
		title,
		renderer: 'local',
		outline,
		sections,
		continued,
		text: out,
		truncated,
		publishedAt,
		paywalled: paywalled || undefined,
		validators: cond.validators,
	};
}

function fromChain(url: URL, doc: RemoteDoc & { renderer: Renderer }, maxChars: number): ScrapeResult {
	let markdown = cleanReaderMarkdown(stripDataUriImages(doc.markdown));
	let title = doc.title;
	if (looksLikeHtml(markdown)) {
		const extracted = extractHtml(markdown);
		markdown = extracted.text;
		if (extracted.title) title = extracted.title;
	}
	const { outline, sections, continued } = sliceSections(markdown);
	const { text, truncated } = joinSections(outline, sections, maxChars);
	return { url: url.toString(), title, renderer: doc.renderer, outline, sections, continued, text, truncated };
}

// Archive serves DEAD pages only (404), never 403-walls.
function isJinaProxy(url: URL): boolean {
	return url.hostname === 'r.jina.ai' || url.hostname === 's.jina.ai';
}

async function archivedFetch(
	url: URL,
	signal: AbortSignal | undefined,
	maxChars: number,
): Promise<ScrapeResult | undefined> {
	if (signal?.aborted) return undefined;
	if (isPrivateHost(url.hostname)) return undefined;
	let snapshotUrl: string | undefined;
	let snapTs: string | undefined;
	const { ctrl, done } = withTimeout('archive lookup', 10_000, signal);
	try {
		const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url.toString())}`, {
			signal: ctrl.signal,
			headers: { Accept: 'application/json' },
		});
		if (res.ok) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
			const d = (await res.json()) as {
				archived_snapshots?: { closest?: { url?: string; status?: string; timestamp?: string } };
			};
			const snap = d.archived_snapshots?.closest;
			if (snap?.url && snap.status === '200') snapshotUrl = snap.url;
			snapTs = snap?.timestamp;
		}
	} finally {
		done();
	}
	try {
		if (!snapshotUrl || signal?.aborted) return undefined;
		const { body, contentType } = await localFetch(new URL(snapshotUrl), signal);
		if (!/html|text/.test(contentType)) return undefined;
		const extracted = extractHtml(body);
		if (extracted.text.length < LOCAL_MIN_TEXT) return undefined;
		const { outline, sections, continued } = sliceSections(extracted.text, DEFAULT_SECTION_CAP, extracted.title);
		const { text: out, truncated } = joinSections(outline, sections, maxChars);
		if (!out) return undefined;
		const snapDate =
			typeof snapTs === 'string' && snapTs.length >= 8
				? `${snapTs.slice(0, 4)}-${snapTs.slice(4, 6)}-${snapTs.slice(6, 8)}`
				: 'unknown date';
		return {
			url: url.toString(),
			title: `${extracted.title || url.hostname} [ARCHIVED copy ${snapDate} — live page is gone]`,
			renderer: 'local',
			outline,
			sections,
			continued,
			text: out,
			truncated,
			publishedAt: extracted.publishedAt,
		};
	} catch {
		return undefined;
	}
}

export async function scrape(urlRaw: string, opts: ScrapeOptions = {}): Promise<ScrapeResult> {
	const cfg = getConfig();
	const url = validateUrl(urlRaw, opts.allowPrivate ?? cfg.allowPrivate);
	const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;
	const render = opts.render ?? 'auto';

	if (opts.signal?.aborted) return emptyResult(url, ABORT_ERROR);

	if (render === 'local') {
		try {
			const forced = await tryLocal(url, 'local', opts.signal, maxChars, opts.validators);
			if (forced === 'not-modified')
				return { ...emptyResult(url, ABORT_ERROR), error: 'not-modified', renderer: 'local' };
			return forced!;
		} catch (e) {
			return opts.signal?.aborted ? emptyResult(url, ABORT_ERROR) : emptyResult(url, sanitizeError(e));
		}
	}

	if (render === 'auto') {
		let pdf = false;
		try {
			const probe = await localFetch(url, opts.signal, opts.validators);
			pdf = isPdf(probe.contentType, probe.body.slice(0, 5));
		} catch (e) {
			pdf = e instanceof UnreadablePageError && /application\/pdf/.test(e.message);
		}
		if (pdf && !isJinaProxy(url)) {
			const chainResult = await remoteChain(url, opts.signal, usableReaderDoc);
			if (chainResult.ok) return fromChain(url, chainResult.doc, maxChars);
			if (chainResult.aborted || opts.signal?.aborted) return emptyResult(url, ABORT_ERROR);
			return emptyResult(url, 'PDF requires a reader (jina, tavily, exa, you, firecrawl, parallel); none succeeded');
		}
		let local: ScrapeResult | 'not-modified' | undefined;
		let localError: unknown;
		try {
			local = await tryLocal(url, 'auto', opts.signal, maxChars, opts.validators);
		} catch (e) {
			if (opts.signal?.aborted) return emptyResult(url, ABORT_ERROR);
			localError = e;
		}
		if (local === 'not-modified') {
			return { ...emptyResult(url, ABORT_ERROR), error: 'not-modified', renderer: 'local' };
		}
		if (local) return local;
		if (localError instanceof UnreadablePageError) return emptyResult(url, sanitizeError(localError));
		if (localError instanceof HttpError && localError.status === 404) {
			const archived = await archivedFetch(url, opts.signal, maxChars);
			if (archived) return archived;
			return emptyResult(url, sanitizeError(localError));
		}
		if (isJinaProxy(url)) {
			return emptyResult(
				url,
				localError
					? `${sanitizeError(localError)} (jina proxy; target walled or unavailable)`
					: 'jina reader returned no usable content for the target (walled or unavailable)',
			);
		}
	}

	const chainResult = await remoteChain(url, opts.signal, usableReaderDoc);
	if (!chainResult.ok) {
		return chainResult.aborted || opts.signal?.aborted
			? emptyResult(url, ABORT_ERROR)
			: emptyResult(url, chainResult.error);
	}
	return fromChain(url, chainResult.doc, maxChars);
}
