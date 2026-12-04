/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential network/rendering loops: order and retry state are load-bearing */
/**
 * Fetch orchestration: URL validation, GitHub README shortcuts, local
 * extraction, archive.org fallback for dead pages, reader chain dispatch.
 * Pure text pipeline (entity decode, extraction, filters, sectioning) lives
 * in text.ts; HTTP + reader backends in transport.ts. SSRF: private/loopback
 * numeric literals are rejected on the local path; see isPrivateHost for the
 * deliberate scope.
 */
import { getConfig, sanitizeError } from './config';
import { ABORT_ERROR } from './config';
import { isPrivateHost, validateUrl } from './urls';
import {
	localFetch,
	looksLikeHtml,
	remoteChain,
	isRawText,
	isLowQualityOutput,
	stripDataUriImages,
	withTimeout,
	type RemoteDoc,
	type Renderer,
} from './transport';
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

export { isPrivateHost, validateUrl } from './urls'; // public surface unchanged; the gates live in the URL leaf
export { cleanReaderMarkdown, decodeHtmlEntities, extractHtml, joinSections, notFoundDoc, sliceSections } from './text';

const DEFAULT_MAX_CHARS = 12000;
const LOCAL_MIN_TEXT = 240;
const LOCAL_MIN_OUTPUT = 200;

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

const GITHUB_REPO_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/?|\?.*)?$/;
const GITHUB_BLOB_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/blob\/([^/]+)\/(.+)$/;

function readmeCandidates(url: URL): string[] {
	if (url.hostname !== 'github.com') return [];
	const repo = GITHUB_REPO_RE.exec(url.pathname);
	if (repo) {
		return ['README.md', 'readme.md', 'README.rst', 'README.org'].map(
			(name) => `https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/HEAD/${name}`,
		);
	}
	const blob = GITHUB_BLOB_RE.exec(url.pathname);
	if (blob) {
		return [`https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}/${blob[4]}`];
	}
	return [];
}

async function scrapeReadme(origUrl: URL, opts: ScrapeOptions, maxChars: number): Promise<ScrapeResult | undefined> {
	const isBlob = GITHUB_BLOB_RE.test(origUrl.pathname);
	const minLen = isBlob ? 1 : 500;
	for (const rawUrl of readmeCandidates(origUrl)) {
		try {
			const { body, contentType } = await localFetch(new URL(rawUrl), opts.signal);
			if (!isRawText(contentType) || body.length < minLen) continue;
			const text = stripToAscii(decodeHtmlEntities(body));
			if (text.length < (isBlob ? 1 : LOCAL_MIN_TEXT)) continue;
			const { outline, sections, continued } = sliceSections(text);
			const { text: out, truncated } = joinSections(outline, sections, maxChars);
			if (!out) continue;
			const label = isBlob ? 'source (github.com)' : 'README (github.com)';
			return {
				url: origUrl.toString(),
				title: `${origUrl.pathname.split('/')[2]} — ${label}`,
				renderer: 'local',
				outline,
				sections,
				continued,
				text: out,
				truncated,
			};
		} catch {
			continue;
		}
	}
	return undefined;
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

// Archive fallback for DEAD pages only (doctrine line): 404/dead-host, never
// 403-walls. Resurrecting lost content is a service; bypassing walls is not.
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

	if (render === 'auto' || render === 'local') {
		const readme = await scrapeReadme(url, opts, maxChars);
		if (readme) return readme;
	}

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

	const isJinaProxy = url.hostname === 'r.jina.ai' || url.hostname === 's.jina.ai';

	if (render === 'auto') {
		let local: ScrapeResult | 'not-modified' | undefined;
		let localErr: string | undefined;
		try {
			local = await tryLocal(url, 'auto', opts.signal, maxChars, opts.validators);
		} catch (e) {
			if (opts.signal?.aborted) return emptyResult(url, ABORT_ERROR);
			localErr = sanitizeError(e);
		}
		if (local === 'not-modified') {
			return { ...emptyResult(url, ABORT_ERROR), error: 'not-modified', renderer: 'local' };
		}
		if (local) return local;
		if (localErr && /HTTP 404|not a readable page|page too large|empty body/.test(localErr)) {
			if (/HTTP 404/.test(localErr)) {
				const archived = await archivedFetch(url, opts.signal, maxChars);
				if (archived) return archived;
			}
			return emptyResult(url, localErr);
		}
		if (isJinaProxy) {
			return emptyResult(
				url,
				localErr
					? `${localErr} (jina proxy; target walled or unavailable)`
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
